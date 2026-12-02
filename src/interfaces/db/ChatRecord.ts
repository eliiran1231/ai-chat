import { Avatar } from '../../classes/Chat';
import type { Uuid } from '../../../shared/Uuid';

export interface ChatRecord {
  id: Uuid;
  name: string;
  status: string;
  avatar: Avatar;
  subtitle?: string;
  timeLabel?: string;
  unreadCount?: number;
  highlightTime?: boolean;
  avatarRing?: boolean;
  tipLabel?: string;
  createdAt: string;
  updatedAt: string;
}
