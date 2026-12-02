import { provideHttpClient } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { MARKED_OPTIONS, provideMarkdown, SANITIZE } from 'ngx-markdown';
import { Chat } from '../../classes/Chat';
import { Message } from '../../classes/Message';
import { DeleteProposal, EditProposal } from '../../classes/Proposals';
import { Supporter } from '../../classes/Supporter';
import { Uuid } from '../../interfaces/db/Uuid';
import { createChatManagerStub } from '../../testing/chat-manager.stub';
import { sanitizeMarkdown } from '../../utils/sanitize-markdown';
import { ChatInputComponent } from '../chat-input-component/chat-input-component';
import { FilePreviewComponent } from '../file-preview-component/file-preview-component';
import { ChatComponent } from './chat-component';

describe('ChatComponent', () => {
  let fixture: ComponentFixture<ChatComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ChatComponent],
      providers: [
        provideHttpClient(),
        provideMarkdown({
          sanitize: {
            provide: SANITIZE,
            useValue: sanitizeMarkdown,
          },
          markedOptions: {
            provide: MARKED_OPTIONS,
            useValue: {
              gfm: true,
              breaks: true,
            },
          },
        }),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ChatComponent);
  });

  async function renderChat(draftMessage: string | Message[] = ''): Promise<Chat> {
    const supporter = new Supporter('test-supporter-id' as Uuid);
    const chat = new Chat(
      'test-chat-id' as Uuid,
      'Test Chat',
      supporter,
      createChatManagerStub(),
      { status: 'Online', avatar: { type: 'text', value: 'TC' } },
    );
    if (typeof draftMessage === 'string') {
      chat.draftMessage.set(draftMessage);
    } else {
      chat.messages.set(draftMessage);
    }

    fixture.componentRef.setInput('chat', chat);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    return chat;
  }

  function createMessage(id: string, value: string, time: Date, from: 'client' | 'supporter' = 'client'): Message {
    return new Message(value, { id: id as Uuid, time, from: { type: from } });
  }

  it('renders a textarea composer with a max of 5 rows', async () => {
    await renderChat();

    const textarea = fixture.nativeElement.querySelector('#message-input') as HTMLTextAreaElement;

    expect(textarea.tagName).toBe('TEXTAREA');
    expect(textarea.style.getPropertyValue('--composer-max-rows')).toBe('5');
  });

  it('sends the message on Enter', async () => {
    const chat = await renderChat('Hello from Enter');
    const textarea = fixture.nativeElement.querySelector('#message-input') as HTMLTextAreaElement;
    const enterEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });

    textarea.dispatchEvent(enterEvent);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(chat.messages()).toHaveLength(1);
    expect(chat.messages()[0].value()).toBe('Hello from Enter');
    expect(chat.draftMessage()).toBe('');
  });

  it('cancels the saved attachment when the preview is closed', async () => {
    const chat = await renderChat();
    const savedPath = 'attachments/test-chat/saved-file';
    vi.spyOn(chat, 'onFileSelected').mockResolvedValue(savedPath);
    const cancelFile = vi.spyOn(chat, 'onFileCanceled').mockResolvedValue(undefined);
    await fixture.componentInstance.openPreviewPage(
      new File(['hello'], 'hello.txt', { type: 'text/plain' }),
    );
    fixture.detectChanges();

    const closeButton = fixture.nativeElement.querySelector('.close-button') as HTMLButtonElement;
    closeButton.click();
    fixture.detectChanges();

    expect(cancelFile).toHaveBeenCalledExactlyOnceWith(savedPath);
    expect(fixture.nativeElement.querySelector('app-file-preview-component')).toBeNull();
  });

  it('cancels the previous attachment before saving a replacement', async () => {
    const chat = await renderChat();
    const file = new File(['hello'], 'hello.txt', { type: 'text/plain' });
    const replacement = new File(['replacement'], 'replacement.txt', { type: 'text/plain' });
    const savedPath = 'attachments/test-chat/first-file';
    const replacementPath = 'attachments/test-chat/replacement';
    let finishCanceling!: () => void;
    const cancellation = new Promise<void>((resolve) => {
      finishCanceling = resolve;
    });
    let finishSaving!: (path: string) => void;
    const replacementSave = new Promise<string>((resolve) => {
      finishSaving = resolve;
    });
    const saveFile = vi
      .spyOn(chat, 'onFileSelected')
      .mockResolvedValueOnce(savedPath)
      .mockReturnValueOnce(replacementSave);
    const cancelFile = vi.spyOn(chat, 'onFileCanceled').mockReturnValue(cancellation);
    await fixture.componentInstance.openPreviewPage(file);
    fixture.detectChanges();

    const preview = fixture.debugElement.query(By.directive(FilePreviewComponent));
    const composer: ChatInputComponent = preview.query(
      By.directive(ChatInputComponent),
    ).componentInstance;
    composer.fileSubmit.emit(replacement);
    fixture.detectChanges();

    const sendButton = preview.nativeElement.querySelector('.send-button') as HTMLButtonElement;
    expect(cancelFile).toHaveBeenCalledExactlyOnceWith(savedPath);
    expect(saveFile).toHaveBeenCalledExactlyOnceWith(file);
    expect(sendButton.disabled).toBe(true);

    finishCanceling();
    await vi.waitFor(() => expect(saveFile).toHaveBeenNthCalledWith(2, replacement));
    expect(sendButton.disabled).toBe(true);

    finishSaving(replacementPath);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(sendButton.disabled).toBe(false);
    });
    expect(preview.nativeElement.querySelector('.file-name')?.textContent).toBe('replacement');
  });

  it('cleans up an attachment whose save finishes after the preview closes', async () => {
    const chat = await renderChat();
    let finishSaving!: (path: string) => void;
    const save = new Promise<string>((resolve) => {
      finishSaving = resolve;
    });
    const saveFile = vi.spyOn(chat, 'onFileSelected').mockReturnValue(save);
    const cancelFile = vi.spyOn(chat, 'onFileCanceled').mockResolvedValue(undefined);
    const file = new File(['hello'], 'hello.txt', { type: 'text/plain' });
    const opening = fixture.componentInstance.openPreviewPage(file);
    await vi.waitFor(() => expect(saveFile).toHaveBeenCalledExactlyOnceWith(file));
    fixture.detectChanges();

    const closeButton = fixture.nativeElement.querySelector('.close-button') as HTMLButtonElement;
    closeButton.click();
    const savedPath = 'attachments/test-chat/saved-file';
    finishSaving(savedPath);
    await opening;
    await vi.waitFor(() => expect(cancelFile).toHaveBeenCalledExactlyOnceWith(savedPath));
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-file-preview-component')).toBeNull();
  });

  it('keeps sending disabled if saving the file fails', async () => {
    const chat = await renderChat();
    const error = new Error('Save failed');
    vi.spyOn(chat, 'onFileSelected').mockRejectedValue(error);
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await fixture.componentInstance.openPreviewPage(new File(['hello'], 'hello.txt'));
      fixture.detectChanges();

      const sendButton = fixture.nativeElement.querySelector('.send-button') as HTMLButtonElement;
      expect(sendButton.disabled).toBe(true);
      expect(logError).toHaveBeenCalledWith(error);
    } finally {
      logError.mockRestore();
    }
  });

  it('renders AI messages as markdown', async () => {
    const message = new Message('**bold** and *italic*');
    message.from.set({ type: 'supporter' });
    await renderChat([message]);

    await vi.waitFor(() => {
      const bubble = fixture.nativeElement.querySelector('.message-markdown') as HTMLElement | null;

      expect(bubble?.querySelector('strong')?.textContent).toBe('bold');
      expect(bubble?.querySelector('em')?.textContent).toBe('italic');
    });
  });

  it('projects edit and delete proposals onto their original messages without selecting them', async () => {
    const message = createMessage('proposal-target', 'Original', new Date(2026, 5, 15));
    const chat = await renderChat([message]);
    const replacement = message.clone();
    replacement.value.set('Replacement', true);

    chat.user.negotiator.activeProposal.set(
      new EditProposal(new Set([{ oldMessage: message, newMessage: replacement }])),
    );
    expect(fixture.componentInstance.proposalTypeFor(message)).toBe('edit');
    expect(fixture.componentInstance.selectedMessages().messages().has(message)).toBe(false);

    chat.user.negotiator.activeProposal.set(new DeleteProposal(new Set([message])));
    expect(fixture.componentInstance.proposalTypeFor(message)).toBe('delete');
  });

  it('renders user messages through the message bubble markdown view', async () => {
    const message = new Message('**bold**');
    message.from.set({ type: 'client' });
    await renderChat([message]);

    await vi.waitFor(() => {
      const bubble = fixture.nativeElement.querySelector('.message-markdown') as HTMLElement | null;

      expect(bubble?.querySelector('strong')?.textContent).toBe('bold');
    });
  });

  it('renders markdown files as img elements', async () => {
    const message = new Message(
      '![A mushroom-head robot drinking bubble tea](https://upload.wikimedia.org/wikipedia/commons/9/91/Pizza-3007395.jpg)',
    );
    message.from.set({ type: 'supporter' });
    await renderChat([
      message,
    ]);

    await vi.waitFor(() => {
      const file = fixture.nativeElement.querySelector(
        '.message-markdown img',
      ) as HTMLImageElement | null;

      expect(file?.getAttribute('src')).toBe(
        'https://upload.wikimedia.org/wikipedia/commons/9/91/Pizza-3007395.jpg',
      );
      expect(file?.getAttribute('alt')).toBe('A mushroom-head robot drinking bubble tea');
    });
  });

  it('renders one date separator per message day', async () => {
    await renderChat([
      createMessage('first', 'First', new Date(2026, 5, 15, 9)),
      createMessage('second', 'Second', new Date(2026, 5, 15, 10)),
      createMessage('third', 'Third', new Date(2026, 5, 16, 9)),
    ]);

    const separators = fixture.nativeElement.querySelectorAll('.date-separator time');

    expect(separators).toHaveLength(2);
    expect(separators[0].textContent.trim()).toBe('Jun 15, 2026');
    expect(separators[0].getAttribute('datetime')).toBe('2026-06-15');
  });

  it('starts a new bubble group when the date changes', async () => {
    await renderChat([
      createMessage('first', 'First', new Date(2026, 5, 15, 9)),
      createMessage('second', 'Second', new Date(2026, 5, 16, 9)),
    ]);
    const bubbles = fixture.nativeElement.querySelectorAll('.message-bubble');

    expect(bubbles[1].classList.contains('message-bubble--with-tail')).toBe(true);
  });
});
