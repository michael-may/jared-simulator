import { Component, OnInit, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { EngineService } from '../engine.service';
import { SaveMeta } from '../../engine/SaveSystem';

@Component({
  selector: 'app-menu',
  templateUrl: './menu.component.html',
  styleUrl: './menu.component.scss',
  imports: [DecimalPipe],
})
export class MenuComponent implements OnInit {
  readonly slots = signal<(SaveMeta | null)[]>([]);

  constructor(private engine: EngineService) {}

  ngOnInit(): void {
    this.refresh();
  }

  refresh(): void {
    this.slots.set(this.engine.engine.save.list());
  }

  newGame(slot: number): void {
    this.engine.dispatch({ type: 'newGame', slot });
    this.refresh();
  }

  load(slot: number): void {
    const result = this.engine.dispatch({ type: 'loadSlot', slot });
    if (!result.ok && result.message) this.engine.engine.bus.emit({ type: 'toast', message: result.message });
    this.refresh();
  }

  delete(slot: number): void {
    this.engine.engine.save.remove(slot);
    this.refresh();
  }
}