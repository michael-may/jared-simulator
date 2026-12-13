import { Pipe, PipeTransform } from '@angular/core';

/**
 * Signed currency: `-$2,000.00`, never `$-2,000.00`.
 *
 * Savings starts negative — the player begins $2,000 behind on rent — so a negative
 * balance is an expected display, not an edge case. The template alternative
 * `${{ v | number }}` puts the minus inside the dollar sign, which reads as a typo.
 *
 * The DOS terminal has its own copy of this logic because it renders into a character
 * grid and cannot use Angular pipes; keep the two in step if the format changes.
 */
@Pipe({ name: 'money' })
export class MoneyPipe implements PipeTransform {
  transform(value: number | null | undefined): string {
    if (value === null || value === undefined || Number.isNaN(value)) return '$0.00';
    const sign = value < 0 ? '-' : '';
    const abs = Math.abs(value).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return `${sign}$${abs}`;
  }
}