import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import RenderButton, { scalesFor } from './RenderButton.jsx';

const store = new Map();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) });
});
const show = (props = {}) => {
  const onRender = vi.fn();
  const view = render(<RenderButton size={{ width: 720, height: 1280 }} onRender={onRender} {...props}>Randează MP4</RenderButton>);
  return { onRender, view };
};
const openMenu = () => fireEvent.click(screen.getByRole('button', { name: 'Opțiuni de randare' }));

describe('render button', () => {
  it('offers only the sizes the renderer can produce', () => {
    expect(scalesFor(720, 1280)).toEqual([1, 2, 3]);
    expect(scalesFor(1920, 1080)).toEqual([1, 2]);
    expect(scalesFor(1280, 720)).toEqual([1, 2, 3]);
    expect(scalesFor(2560, 1440)).toEqual([1]);
  });
  it('renders with the defaults on a plain click', () => {
    const { onRender } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Randează MP4' }));
    expect(onRender.mock.calls).toEqual([[]]);
  });
  it('renders with the chosen options, remembers them, and keeps the main click on the defaults', () => {
    const first = show();
    openMenu();
    fireEvent.change(screen.getByLabelText('Calitate'), { target: { value: 'delivery' } });
    fireEvent.change(screen.getByLabelText('Cadre pe secundă'), { target: { value: '60' } });
    fireEvent.change(screen.getByLabelText('Rezoluție MP4'), { target: { value: '2' } });
    expect(screen.getByRole('dialog')).toHaveTextContent('până la 8 ori');
    fireEvent.click(screen.getByRole('button', { name: 'Randează cu aceste opțiuni' }));
    expect(first.onRender).toHaveBeenCalledWith({ quality: 'delivery', fps: 60, scale: 2 });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Randează MP4' }));
    expect(first.onRender).toHaveBeenLastCalledWith();
    first.view.unmount();
    // A size that does not allow the remembered multiple falls back to the composition size.
    const second = show({ size: { width: 2560, height: 1440 } });
    openMenu();
    expect(screen.getByLabelText('Cadre pe secundă')).toHaveValue('60');
    fireEvent.click(screen.getByRole('button', { name: 'Randează cu aceste opțiuni' }));
    expect(second.onRender).toHaveBeenCalledWith({ quality: 'delivery', fps: 60, scale: 1 });
  });
  it('closes the menu with Escape or a click outside', () => {
    show();
    openMenu(); fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    openMenu(); fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
