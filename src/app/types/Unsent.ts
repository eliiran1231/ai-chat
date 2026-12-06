import { Signal, WritableSignal } from "@angular/core";

export type Unsent<T> = T & {
  id: WritableSignal<string>
};