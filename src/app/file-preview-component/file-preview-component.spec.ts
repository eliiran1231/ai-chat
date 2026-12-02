import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ChatInputComponent } from '../chat-input-component/chat-input-component';
import { FilePreviewComponent } from './file-preview-component';

describe('FilePreviewComponent', () => {
  const savedPath = 'attachments/test-chat/first-file';
  let file: File;
  let fixture: ComponentFixture<FilePreviewComponent>;
  let preview: HTMLElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [FilePreviewComponent] }).compileComponents();

    file = new File(['image'], 'photo.png', { type: 'image/png' });
    fixture = TestBed.createComponent(FilePreviewComponent);
    preview = fixture.nativeElement;
    fixture.componentRef.setInput('file', file);
    fixture.componentRef.setInput('filePath', savedPath);
  });

  async function renderPreview(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('shows loading and disables sending until it receives a saved path', async () => {
    fixture.componentRef.setInput('filePath', '');
    fixture.detectChanges();

    const sendButton = preview.querySelector<HTMLButtonElement>('.send-button')!;
    expect(preview.querySelector('#loading-preview')).not.toBeNull();
    expect(preview.querySelector('.preview-image')).toBeNull();
    expect(sendButton.disabled).toBe(true);

    fixture.componentRef.setInput('filePath', savedPath);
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

  it('emits a cancellation when the preview is closed', async () => {
    const canceled = vi.fn();
    fixture.componentInstance.canceled.subscribe(canceled);
    await renderPreview();

    preview.querySelector<HTMLButtonElement>('.close-button')!.click();

    expect(canceled).toHaveBeenCalledTimes(1);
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

  it('emits the replacement file selected in the composer', async () => {
    const replacement = new File(['replacement'], 'replacement.txt', { type: 'text/plain' });
    const fileSelected = vi.fn();
    fixture.componentInstance.fileSelected.subscribe(fileSelected);
    await renderPreview();

    const composer: ChatInputComponent = fixture.debugElement.query(
      By.directive(ChatInputComponent),
    ).componentInstance;
    composer.fileSubmit.emit(replacement);
    expect(fileSelected).toHaveBeenCalledExactlyOnceWith(replacement);
  });
});
