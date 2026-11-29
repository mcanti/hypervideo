import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import MentionTextarea from './MentionTextarea.jsx';

const assets = [{ id: 'a1', name: 'alfa.png', kind: 'image' }, { id: 'b2', name: 'beta.mp4', kind: 'video' }];
function Harness() {
  const [value, setValue] = useState('');
  return <MentionTextarea aria-label="Brief" value={value} onChange={setValue} assets={assets} />;
}
const type = (field, text) => fireEvent.change(field, { target: { value: text, selectionStart: text.length } });

describe('MentionTextarea', () => {
  it('picks an asset with the keyboard and keeps typing after it', () => {
    render(<Harness />);
    const field = screen.getByLabelText('Brief');
    type(field, 'Vezi @');
    expect(screen.getAllByRole('option')).toHaveLength(2);
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(field.value).toBe('Vezi @[beta.mp4](b2) ');
    expect(field.selectionStart).toBe(field.value.length);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
  it('closes with Escape', () => {
    render(<Harness />);
    const field = screen.getByLabelText('Brief');
    type(field, '@al');
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});
