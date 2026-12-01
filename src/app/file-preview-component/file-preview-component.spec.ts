import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ChatInputComponent } from '../chat-input-component/chat-input-component';
import { FilePreviewComponent } from './file-preview-component';

describe('FilePreviewComponent', () => {
  const savedPath = 'attachments/test-chat/first-file';
  const saveFile = vi.fn<(file: File) => Promise<string>>();
  const cancelFile = vi.fn<(filePath: string | undefined) => Promise<void>>();
  let file: File;
  let fixture: ComponentFixture<FilePreviewComponent>;
  let preview: HTMLElement;

  beforeEach(async () => {
    saveFile.mockReset().mockResolvedValue(savedPath);
    cancelFile.mockReset().mockResolvedValue(undefined);
    await TestBed.configureTestingModule({ imports: [FilePreviewComponent] }).compileComponents();

    file = new File(['image'], 'photo.png', { type: 'image/png' });
    fixture = TestBed.createComponent(FilePreviewComponent);
    preview = fixture.nativeElement;
    fixture.componentRef.setInput('file', file);
    fixture.componentRef.setInput('onFileSelected', saveFile);
    fixture.componentRef.setInput('onFileCanceled', cancelFile);
  });

  async function renderPreview(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('shows loading and disables sending until the image is saved', async () => {
    let finishSaving!: (path: string) => void;
    saveFile.mockReturnValueOnce(new Promise<string>((resolve) => {
      finishSaving = resolve;
    }));

    fixture.detectChanges();

    const sendButton = preview.querySelector<HTMLButtonElement>('.send-button')!;
    expect(saveFile).toHaveBeenCalledExactlyOnceWith(file);
    expect(preview.querySelector('#loading-preview')).not.toBeNull();
    expect(preview.querySelector('.preview-image')).toBeNull();
    expect(sendButton.disabled).toBe(true);

    finishSaving(savedPath);
    await renderPreview();

    const image = preview.querySelector<HTMLImageElement>('.preview-image');
    expect(preview.querySelector('#loading-preview')).toBeNull();
    expect(image?.getAttribute('src')).toBe(savedPath);
    expect(image?.alt).toBe(file.name);
    expect(sendButton.disabled).toBe(false);
  });

  it('uses the provided alternative text for images', async () => {
    fixture.componentRef.setInput('fileAlt', 'A mountain at sunset');

    await renderPreview();

    expect(preview.querySelector<HTMLImageElement>('.preview-image')?.alt).toBe(
      'A mountain at sunset',
    );
  });

  it.each([
    ['archive.tar.gz', 'archive.tar', 'gz'],
    ['README', 'README', ''],
  ])('renders file details for %s', async (filename, name, extension) => {
    const attachment = new File(['hello'], filename, { type: 'application/octet-stream' });
    fixture.componentRef.setInput('file', attachment);

    await renderPreview();

    expect(preview.querySelector('.preview-image')).toBeNull();
    expect(preview.querySelector('.file-name')?.textContent).toBe(name);
    expect(preview.querySelector('.file-size')?.textContent).toContain('5 B');
    expect(preview.querySelector('.file-extension')?.textContent?.trim()).toBe(
      extension ? `Type: ${extension}` : 'Type:',
    );
  });

  it('keeps sending disabled if saving the file fails', async () => {
    saveFile.mockRejectedValueOnce(new Error('Save failed'));
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      await renderPreview();

      expect(fixture.componentInstance.previewFailed()).toBe(true);
      expect(preview.querySelector<HTMLButtonElement>('.send-button')?.disabled).toBe(true);
    } finally {
      logError.mockRestore();
    }
  });

  it('emits the saved attachment path when the preview is closed', async () => {
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    await renderPreview();

    preview.querySelector<HTMLButtonElement>('.close-button')!.click();

    expect(closed).toHaveBeenCalledExactlyOnceWith(savedPath);
  });

  it('submits the caption, attachment metadata, and original File, then clears the composer', async () => {
    const submitted = vi.fn();
    fixture.componentInstance.submitted.subscribe(submitted);
    await renderPreview();

    const caption = preview.querySelector<HTMLTextAreaElement>('textarea')!;
    caption.value = '  A mountain at sunset  ';
    caption.dispatchEvent(new Event('input', { bubbles: true }));
    preview.querySelector<HTMLButtonElement>('.send-button')!.click();
    await renderPreview();

    expect(submitted).toHaveBeenCalledExactlyOnceWith({
      value: 'A mountain at sunset',
      options: {
        attachment: {
          name: 'photo',
          extension: 'png',
          size: file.size,
          type: file.type,
          url: savedPath,
        },
      },
      file,
    });
    expect(submitted.mock.calls[0][0].file).toBe(file);
    expect(caption.value).toBe('');
  });

  it('waits for cancellation before saving a replacement and for the save before sending it', async () => {
    const replacement = new File(['replacement'], 'replacement.txt', { type: 'text/plain' });
    const replacementPath = 'attachments/test-chat/replacement-file';
    const submitted = vi.fn();
    fixture.componentInstance.submitted.subscribe(submitted);
    await renderPreview();

    let finishCanceling!: () => void;
    cancelFile.mockReturnValueOnce(new Promise<void>((resolve) => {
      finishCanceling = resolve;
    }));
    let finishSaving!: (path: string) => void;
    saveFile.mockReturnValueOnce(new Promise<string>((resolve) => {
      finishSaving = resolve;
    }));

    const composer: ChatInputComponent = fixture.debugElement.query(
      By.directive(ChatInputComponent),
    ).componentInstance;
    composer.fileSubmit.emit(replacement);
    fixture.detectChanges();

    expect(cancelFile).toHaveBeenCalledExactlyOnceWith(savedPath);
    expect(saveFile).toHaveBeenCalledTimes(1);

    finishCanceling();
    await renderPreview();

    const sendButton = preview.querySelector<HTMLButtonElement>('.send-button')!;
    expect(saveFile).toHaveBeenNthCalledWith(2, replacement);
    expect(preview.querySelector('#loading-preview')).not.toBeNull();
    expect(sendButton.disabled).toBe(true);
    sendButton.click();
    expect(submitted).not.toHaveBeenCalled();

    finishSaving(replacementPath);
    await renderPreview();

    expect(preview.querySelector('.preview-image')).toBeNull();
    expect(preview.querySelector('.file-name')?.textContent).toBe('replacement');
    expect(sendButton.disabled).toBe(false);
    sendButton.click();
    expect(submitted).toHaveBeenCalledExactlyOnceWith({
      value: '',
      options: {
        attachment: {
          name: 'replacement',
          extension: 'txt',
          size: replacement.size,
          type: replacement.type,
          url: replacementPath,
        },
      },
      file: replacement,
    });
    expect(submitted.mock.calls[0][0].file).toBe(replacement);
  });
});
