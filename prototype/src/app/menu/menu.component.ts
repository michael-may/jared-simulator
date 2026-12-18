import { Component, OnInit, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { EngineService } from '../engine.service';
import { MoneyPipe } from '../money.pipe';
import { SaveMeta } from '../../engine/SaveSystem';

/** bundled runtime libraries + their licenses (prototype: links stand in for
 *  bundled license texts — the proper build ships them inline) */
const LICENSES = [
  {
    name: 'lightweight-charts',
    license: 'Apache License 2.0',
    copyright: '© TradingView Team',
    url: 'https://github.com/tradingview/lightweight-charts/blob/master/LICENSE',
  },
  {
    name: '@dimforge/rapier3d-compat',
    license: 'Apache License 2.0',
    copyright: '© Dimforge',
    url: 'https://github.com/dimforge/rapier.rs',
  },
  {
    name: 'three',
    license: 'MIT License',
    copyright: '© 2010–2026 three.js authors',
    url: 'https://github.com/mrdoob/three.js/blob/dev/LICENSE',
  },
  {
    name: 'Angular',
    license: 'MIT License',
    copyright: '© Google',
    url: 'https://github.com/angular/angular/blob/main/LICENSE',
  },
  {
    name: 'rxjs',
    license: 'MIT License',
    copyright: '© Google',
    url: 'https://github.com/reactivex/rxjs/blob/master/LICENSE.md',
  },
  {
    name: 'tslib',
    license: '0BSD',
    copyright: '© Microsoft',
    url: 'https://github.com/tslib/tslib/blob/main/LICENSE.txt',
  },
];

@Component({
  selector: 'app-menu',
  templateUrl: './menu.component.html',
  styleUrl: './menu.component.scss',
  imports: [DecimalPipe, MoneyPipe],
})
export class MenuComponent implements OnInit {
  readonly slots = signal<(SaveMeta | null)[]>([]);
  readonly showLicenses = signal(false);
  readonly licenses = LICENSES;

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
    if (!result.ok && result.message)
      this.engine.engine.bus.emit({ type: 'toast', message: result.message });
    this.refresh();
  }

  delete(slot: number): void {
    this.engine.engine.save.remove(slot);
    this.refresh();
  }
}
