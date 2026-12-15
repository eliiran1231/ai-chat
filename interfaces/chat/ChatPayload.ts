import type { AvatarPayload } from './AvatarPayload.js';

export interface ChatPayload {
  name: string;
  status: string;
  avatar: AvatarPayload;
  subtitle?: string | null;
  timeLabel?: string | null;
  unreadCount?: number | null;
  highlightTime?: boolean;
  avatarRing?: boolean;
  tipLabel?: string | null;
}
