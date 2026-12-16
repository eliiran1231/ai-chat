import { Component, computed, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Attachment, MessageOptions } from '../../classes/Message';
import { ChatInputComponent } from '../chat-input-component/chat-input-component';
import { FilesizePipe } from '../../pipes/filesize.pipe';
import { TranslatePipe } from '../shared/translate.pipe';

@Component({
  selector: 'app-file-preview-component',
  imports: [FormsModule, FilesizePipe, ChatInputComponent, TranslatePipe],
  templateUrl: './file-preview-component.html',
  styleUrl: './file-preview-component.scss',
})
export class FilePreviewComponent implements OnInit {
  file = input.required<File>();
  fileAlt = input<string | undefined>(undefined);
  filePath = input('');
  failed = input(false);
  initialCaption = input('');
  caption = signal('');
  resolvedFileAlt = computed(() => this.fileAlt() ?? this.file().name);
  fileInfo = computed<Attachment>(() => {
    const file = this.file();
    const dotIndex = file.name.lastIndexOf('.');
    return {
      name: dotIndex >= 0 ? file.name.slice(0, dotIndex) : file.name,
      extension: dotIndex >= 0 ? file.name.slice(dotIndex + 1) : '',
      url: this.filePath(),
      size: file.size,
      type: file.type,
    };
  });

  ngOnInit(): void {
    this.caption.set(this.initialCaption());
  }

  canceled = output<void>();
  fileSelected = output<File>();
  submitted = output<{ value: string; options?: MessageOptions; file: File }>();

  submitFile(message: string): void {
    this.submitted.emit({
      value: message,
      options: { attachment: this.fileInfo() },
      file: this.file(),
    });
    this.caption.set('');
  }
}
