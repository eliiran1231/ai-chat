import { Injectable, NgZone } from '@angular/core';

/** A rejected IPC invocation whose delivery or execution outcome is unknown to Angular. */
export class ElectronInvocationError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : 'Electron invocation failed.', { cause });
  }
}

@Injectable({
  providedIn: 'root',
})
export class ElectronService {
  constructor(private ngZone: NgZone) {}

  isElectronAvailable(): boolean {
    return typeof window !== 'undefined' && typeof window.electronAPI?.invoke === 'function';
  }

  async invoke<T>(channel: string, payload?: unknown): Promise<T> {
    if (!this.isElectronAvailable()) {
      return Promise.reject(new Error('Electron API is not available.'));
    }
    const invocation = window.electronAPI!.invoke<T>(channel, payload);
    return invocation.then(
      (result) => this.ngZone.runTask(() => result),
      (error: unknown) => this.ngZone.runTask(() => Promise.reject(new ElectronInvocationError(error))),
    );
  }

  on<T>(channel: string, listener: (payload: T) => void): () => void {
    if (!this.isElectronAvailable() || !window.electronAPI?.on) return () => {};
    return window.electronAPI.on<T>(channel, (payload) => this.ngZone.run(() => listener(payload)));
  }
}
