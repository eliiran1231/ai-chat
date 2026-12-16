import { WritableSignal } from '@angular/core';
import { Uuid } from '../../../shared/Uuid';

export type Unsent<T> = T & {
  id: WritableSignal<Uuid>;
};
