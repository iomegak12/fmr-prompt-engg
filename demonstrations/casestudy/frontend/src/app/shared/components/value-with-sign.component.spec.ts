import { ComponentFixture, TestBed } from '@angular/core/testing';

import { ValueWithSignComponent } from './value-with-sign.component';
import { StaleBannerComponent } from './stale-banner.component';

/**
 * The two components carrying an accessibility requirement rather than a
 * layout: gain/loss must never be colour alone (LLD 33.5), and the stale banner
 * must be announced and must not be dismissible (FR-34, FR-36).
 */
describe('ValueWithSignComponent', () => {
  let fixture: ComponentFixture<ValueWithSignComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [ValueWithSignComponent] }).compileComponents();
    fixture = TestBed.createComponent(ValueWithSignComponent);
  });

  /** @returns the rendered text with whitespace collapsed */
  function render(value: string | null, kind: 'money' | 'percent' = 'money'): string {
    fixture.componentRef.setInput('value', value);
    fixture.componentRef.setInput('kind', kind);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ').trim();
  }

  it('emits an arrow AND a sign alongside the colour class', () => {
    const text = render('7856.52');

    expect(text).toContain('▲');
    expect(text).toContain('+₹7,856.52');
    expect((fixture.nativeElement as HTMLElement).querySelector('.pg-gain')).toBeTruthy();
  });

  it('marks a loss with a down arrow and a true minus sign', () => {
    const text = render('-106942.11');

    expect(text).toContain('▼');
    expect(text).toContain('−'); // U+2212, not a hyphen
    expect((fixture.nativeElement as HTMLElement).querySelector('.pg-loss')).toBeTruthy();
  });

  it('hides the arrow from screen readers, since the sign already says it', () => {
    render('7856.52');
    const arrow = (fixture.nativeElement as HTMLElement).querySelector('.pg-arrow');

    expect(arrow?.getAttribute('aria-hidden')).toBe('true');
  });

  it('renders a dash for null, never a zero', () => {
    expect(render(null)).toBe('—');
    expect((fixture.nativeElement as HTMLElement).querySelector('.pg-unavailable')).toBeTruthy();
  });

  it('renders a flat value without a sign or an arrow', () => {
    const text = render('0.00');

    expect(text).toBe('₹0.00');
    expect(text).not.toContain('+');
    expect(text).not.toContain('▲');
  });

  it('appends a percent symbol in percent mode', () => {
    expect(render('27.31', 'percent')).toContain('+27.31%');
  });
});

describe('StaleBannerComponent', () => {
  let fixture: ComponentFixture<StaleBannerComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [StaleBannerComponent] }).compileComponents();
    fixture = TestBed.createComponent(StaleBannerComponent);
    fixture.componentRef.setInput('asOfDate', '2026-08-13');
    fixture.detectChanges();
  });

  it('is announced to assistive technology', () => {
    // Otherwise a non-sighted customer is left with silently outdated figures.
    const banner = (fixture.nativeElement as HTMLElement).querySelector('[role="status"]');
    expect(banner).toBeTruthy();
  });

  it('names the effective As-Of date', () => {
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('13-Aug-2026');
  });

  it('offers no way to dismiss it (FR-34)', () => {
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelectorAll('button').length).toBe(0);
    expect(host.querySelectorAll('a').length).toBe(0);
  });
});
