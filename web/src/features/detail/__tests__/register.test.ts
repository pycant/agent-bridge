import { beforeEach, describe, expect, it } from 'vitest';
import { clearViewRegistry, listViewPatterns, resolveView } from '../../../core/registry';
import { detailsResolver, editResolver, registerDetailViews } from '../index';

describe('registerDetailViews', () => {
  beforeEach(() => {
    clearViewRegistry();
  });

  it('registers the edit: and details: patterns', () => {
    registerDetailViews();
    expect(listViewPatterns()).toEqual(expect.arrayContaining(['edit:', 'details:']));

    const editNew = resolveView('edit:new');
    expect(editNew).not.toBeNull();
    expect(editNew!.key).toBe('edit:new');
    expect(editNew!.icon).toBe('edit');
    expect(typeof editNew!.render).toBe('function');
    // localized compose title, never a raw dictionary key
    expect(editNew!.title.length).toBeGreaterThan(0);
    expect(editNew!.title).not.toBe('edit.compose');

    const editConv = resolveView('edit:c-1797916975523-c164');
    expect(editConv).not.toBeNull();
    expect(editConv!.key).toBe('edit:c-1797916975523-c164');
    expect(editConv!.title).toBe('Edit · c164');

    const details = resolveView('details:c-1797916975523-c164');
    expect(details).not.toBeNull();
    expect(details!.icon).toBe('details');
    expect(details!.key).toBe('details:c-1797916975523-c164');
    expect(details!.title).toBe('Details · c164');
    expect(typeof details!.render).toBe('function');
  });

  it('is idempotent (second call keeps a single pattern each and does not throw)', () => {
    registerDetailViews();
    expect(() => registerDetailViews()).not.toThrow();
    const patterns = listViewPatterns();
    expect(patterns.filter((p) => p === 'edit:')).toHaveLength(1);
    expect(patterns.filter((p) => p === 'details:')).toHaveLength(1);
    expect(resolveView('edit:new')!.key).toBe('edit:new');
  });

  it('resolvers build entries for the requested key', () => {
    const e = editResolver('edit:c-1797916975523-0a2f');
    expect(e.key).toBe('edit:c-1797916975523-0a2f');
    expect(e.title).toBe('Edit · 0a2f');
    expect(e.kind).toBe('builtin');

    const d = detailsResolver('details:c-1797916975523-0a2f');
    expect(d.key).toBe('details:c-1797916975523-0a2f');
    expect(d.title).toBe('Details · 0a2f');
  });

  it('does not claim unrelated keys', () => {
    registerDetailViews();
    expect(resolveView('mail:c-1797916975523-c164')).toBeNull();
    expect(resolveView('graph')).toBeNull();
  });
});
