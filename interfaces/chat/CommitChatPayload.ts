import type { Uuid } from '../../shared/Uuid.js';
import type { AvatarPayload } from './AvatarPayload.js';

export interface CommitChatPayload {
  id: Uuid;
  name: string;
  status: string;
  avatar: AvatarPayload;
  subtitle?: string | null;
  timeLabel?: string | null;
  unreadCount: number;
  highlightTime?: boolean;
  avatarRing?: boolean;
  tipLabel?: string | null;
}
