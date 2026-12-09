import { EngineEvent } from './types';

export class EventBus {
  private handlers = new Set<(e: EngineEvent) => void>();

  on(handler: (e: EngineEvent) => void): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  emit(event: EngineEvent): void {
    for (const h of this.handlers) h(event);
  }
}