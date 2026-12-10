import { DatePipe } from '@angular/common';
import { Component, ViewChild, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Answer } from '../../classes/Answer';
import { Chat } from '../../classes/Chat';
import { ChatInputComponent } from '../chat-input-component/chat-input-component';
import { ChatNavbarComponent } from '../chat-navbar-component/chat-navbar-component';
import { MessageBubbleComponent } from '../message-bubble-component/message-bubble-component';
import { Question } from '../../classes/Question';
import { FilePreviewComponent } from '../file-preview-component/file-preview-component';
import { Message, MessageOptions } from '../../classes/Message';
import { NgScrollbar } from 'ngx-scrollbar';
import { NgScrollReachDrop } from 'ngx-scrollbar/reached-event';
import { LucideChevronsDown, LucideDynamicIcon } from '@lucide/angular';
import { Uuid } from '../../../shared/Uuid';
import { ChatMessageDatePipe } from '../../utils/chat-message-date.pipe';
import {
  shouldShowDateSeparator,
  shouldShowMessageTail,
} from '../../utils/chat-message-date-separator';
import { TranslatePipe } from '../shared/translate.pipe';
import { EditProposal } from '../../classes/Proposals';
import { LoggerService } from '../../services/logger.service';
import { ElectronInvocationError } from '../../services/electron.service';

type AttachmentPreview = {
  file: File;
  chat: Chat;
  saving?: boolean;
  path?: string;
  failed?: boolean;
};

@Component({
  selector: 'app-chat',
  imports: [
    MessageBubbleComponent,
    ChatInputComponent,
    FilePreviewComponent,
    ChatNavbarComponent,
    NgScrollbar,
    NgScrollReachDrop,
    DatePipe,
    ChatMessageDatePipe,
    LucideDynamicIcon,
    TranslatePipe,
  ],
  templateUrl: './chat-component.html',
  styleUrl: './chat-component.scss',
})
export class ChatComponent {
  private readonly logger = inject(LoggerService);
  readonly shouldShowDateSeparator = shouldShowDateSeparator;
  readonly shouldShowMessageTail = shouldShowMessageTail;
  readonly chat = input.required<Chat>();
  readonly selectedMessages = computed(() => this.chat().user.createMessageCollection());

  constructor() {
    effect(() => {
      const chat = this.chat();
      this.editingMessage.set(undefined);
      untracked(() => {
        if (this.attachmentPreview()?.chat !== chat) this.cancelPreview();
      });
    });
  }
  showBackButton = input(false);
  back = output<void>();
  readonly SCROLLBAR_OFFSET = 40;
  readonly scrollDownIcon = LucideChevronsDown;
  deleteChat = output<Chat>();
  attachmentPreview = signal<AttachmentPreview | undefined>(undefined);
  searchQuery = signal('');
  matchingMessageIds = computed(() => {
    const normalizedQuery = this.searchQuery().trim().toLocaleLowerCase();
    if (!normalizedQuery) {
      return [];
    }

    return this.chat()
      .messages()
      .filter((message) => message.value().toLocaleLowerCase().includes(normalizedQuery))
      .map((message) => message.id());
  });
  activeSearchResultIndex = signal(-1);
  editingMessage = signal<Message | undefined>(undefined);
  awayFromBottom = signal(false);
  isScrolling = signal(false);
  isAnswerSheetOpen = signal(false);
  isLoadingOlderMessages = signal(false);

  onScroll(): void {
    this.updateAwayFromBottom();
    if (!this.isScrolling()) {
      this.isScrolling.set(true);
    }
  }
  onChatScrollEnd(): void {
    this.isScrolling.set(false);
  }

  onTopReached(): void {
    void this.loadOlderMessages().catch(() => {});
  }

  async loadOlderMessages(): Promise<void> {
    if (this.isLoadingOlderMessages()) return;

    this.isLoadingOlderMessages.set(true);
    try {
      const previousContentHeight = this.scrollbar.adapter.contentHeight;
      const previousScrollTop = this.scrollbar.adapter.scrollTop;
      const loaded = await this.chat().loader.loadNextChunk();

      if (loaded.length > 0) {
        requestAnimationFrame(() => {
          const addedHeight = this.scrollbar.adapter.contentHeight - previousContentHeight;
          this.scrollbar.adapter.scrollYTo(previousScrollTop + addedHeight);
        });
      }
    } catch (error) {
      if (!(error instanceof ElectronInvocationError)) this.logger.error('ui.chat_history_failed', error);
      throw error;
    } finally {
      this.isLoadingOlderMessages.set(false);
    }
  }

  @ViewChild('chatScrollbar') scrollbar!: NgScrollbar;

  async sendMessage(messageValue: string, options?: MessageOptions) {
    let editingMessage = this.editingMessage();
    if (editingMessage) {
      this.closeMessageOptions();
      await editingMessage.edit(messageValue, {
        negotiator: this.chat().user.negotiator,
      });
      return;
    }

    this.chat().supporter.expects() == 'question'
      ? await this.chat().user.ask(new Question(messageValue, options))
      : await this.chat().user.answer(new Answer(messageValue, options));
    this.awayFromBottom.set(false); //little cheat to tell scrollIfNeeded to scroll after message sent
  }

  selectAnswer(
    answer: Answer | Answer[],
    associatedQuestion: Question,
    associatedQuestionIndex: number,
  ): void {
    this.chat().user.onAnswerSelected.next({ answer, associatedQuestion, associatedQuestionIndex });
    this.awayFromBottom.set(false);
  }

  setAnswerSheetOpen(isOpen: boolean): void {
    this.isAnswerSheetOpen.set(isOpen);
  }

  async cancelPreview(): Promise<void> {
    const preview = this.attachmentPreview();
    if (!preview) return;

    this.attachmentPreview.set(undefined);
    if (preview.saving || preview.path) {
      await preview.chat.onFileCanceled(preview.path).catch((error) => {
        if (!(error instanceof ElectronInvocationError)) {
          this.logger.error('ui.attachment_failed', error, { operation: 'cancel' });
        }
      });
    }
  }

  closePreview(file: File): void {
    const preview = this.attachmentPreview();
    this.attachmentPreview.set(undefined);
    void preview?.chat.onFileSubmited(file).catch((error) => {
      if (!(error instanceof ElectronInvocationError)) {
        this.logger.error('ui.attachment_failed', error, { operation: 'save' });
      }
    });
  }

  async openPreviewPage(file: File): Promise<void> {
    this.logger.info('ui.attachment_selected', { sizeBytes: file.size });
    void this.cancelPreview();
    const chat = this.chat();
    const preview: AttachmentPreview = { file, chat, saving: true };
    this.attachmentPreview.set(preview);

    try {
      const path = await chat.onFileSelected(file);
      if (this.attachmentPreview() === preview) {
        this.attachmentPreview.set({ file, chat, path });
      } else if (path) {
        // Cancellation can reach Electron before the renderer finishes reading the file.
        await chat.onFileCanceled(path).catch((error) => {
          if (!(error instanceof ElectronInvocationError)) {
            this.logger.error('ui.attachment_failed', error, { operation: 'cancel' });
          }
        });
      }
    } catch (error) {
      if (this.attachmentPreview() === preview) {
        if (!(error instanceof ElectronInvocationError)) {
          this.logger.error('ui.attachment_failed', error, { operation: 'save' });
        }
        this.attachmentPreview.set({ ...preview, saving: false, failed: true });
      }
    } finally {
      preview.saving = false;
    }
  }

  updateSearch(query: string): void {
    this.searchQuery.set(query);
    this.activeSearchResultIndex.set(this.matchingMessageIds().length ? 0 : -1);
    this.scrollToActiveSearchResult();
  }

  clearSearch(): void {
    this.searchQuery.set('');
    this.activeSearchResultIndex.set(-1);
  }

  openMessageOptions(message: Message): void {
    if (this.editingMessage()) {
      return;
    }
    const selection = this.selectedMessages();
    selection.messages().has(message)
      ? selection.removeMessage(message)
      : selection.addMessage(message);
  }

  closeMessageOptions(): void {
    this.selectedMessages().clearMessages();
    if (this.editingMessage()) this.chat().draftMessage.set('');
    this.editingMessage.set(undefined);
  }

  editMessage(message: Message): void {
    if (message.from()?.type === 'supporter' || !message.editable()) {
      return;
    }
    this.selectedMessages().clearMessages();
    this.selectedMessages().addMessage(message);
    this.editingMessage.set(message);
    this.chat().draftMessage.set(message.value());
  }

  async deleteSelectedMessages(): Promise<void> {
    const selection = this.selectedMessages();
    const messages = [...selection.messages()];
    if (messages.length === 1) {
      selection.clearMessages();
      const [message] = messages;
      if (
        await message.delete({
          negotiator: this.chat().user.negotiator,
        })
      ) {
        selection.removeMessage(message);
      }
      return;
    }

    await selection.delete();
  }

  async retryMessage(message: Message) {
    this.closeMessageOptions();
    await message.retry();
  }

  stepInSearch(steps: number = 1) {
    if (!this.matchingMessageIds().length) {
      return;
    }
    this.activeSearchResultIndex.update((current) => {
      const len = this.matchingMessageIds().length;
      return (current + steps + len) % len;
    });
    this.scrollToActiveSearchResult();
  }

  isActiveSearchMatch(messageId: Uuid): boolean {
    return !!messageId && this.matchingMessageIds()[this.activeSearchResultIndex()] === messageId;
  }

  proposalTypeFor(message: Message): 'edit' | 'delete' | undefined {
    const proposal = this.chat().user.negotiator.activeProposal();
    if (!proposal) return undefined;
    if (proposal instanceof EditProposal) {
      return [...proposal.contents].some(({ oldMessage }) => oldMessage === message)
        ? 'edit'
        : undefined;
    }
    return [...proposal.contents].includes(message) ? 'delete' : undefined;
  }

  private scrollToActiveSearchResult(): void {
    const activeMessageId = this.matchingMessageIds()[this.activeSearchResultIndex()];

    if (activeMessageId === undefined) {
      return;
    }

    requestAnimationFrame(() => {
      document.getElementById(`${activeMessageId}`)?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    });
  }

  onScrollbarUpdate(): void {
    if (!this.awayFromBottom()) {
      void this.scrollToBottom();
      return;
    }

    this.updateAwayFromBottom();
  }

  private updateAwayFromBottom(): void {
    const { contentHeight, clientHeight, scrollTop } = this.scrollbar.adapter;
    this.awayFromBottom.set(contentHeight - clientHeight - scrollTop > this.SCROLLBAR_OFFSET);
  }

  scrollToBottom() {
    return this.scrollbar.scrollTo({
      bottom: 0,
      duration: 0,
    });
  }
}
