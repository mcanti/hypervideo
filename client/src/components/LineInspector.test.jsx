import { useState } from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LineInspector, { insertSound } from './LineInspector.jsx';

function Harness({ lines }) {
  const [texts, setTexts] = useState(lines);
  const [selected, setSelected] = useState(0);
  const line = { id: `line-${selected}`, text: texts[selected], direction: '', offset: 0 };
  return <>
    <button type="button" onClick={() => setSelected(1)}>cealaltă replică</button>
    <LineInspector script={{ voice: 'Kore', style: '' }} item={{ line, duration: 2 }} position={selected + 1} count={texts.length} sceneNumber={1}
      onChange={change => setTexts(all => all.map((text, index) => index === selected && change.text !== undefined ? change.text : text))}
      onVoice={() => {}} onListen={() => {}} onRetake={() => {}} onDelete={() => {}} />
  </>;
}
const field = () => screen.getByRole('textbox', { name: /Ce spune/ });
const add = (user, name) => user.click(screen.getByRole('button', { name: `+ ${name}` }));

describe('narration sound tags', () => {
  it('places a tag without doubling spaces or splitting punctuation', () => {
    expect(insertSound('Salut lume', '<breath>', 5)).toEqual({ text: 'Salut <breath> lume', cursor: 15 });
    expect(insertSound('Salut lume', '<breath>', 6).text).toBe('Salut <breath> lume');
    expect(insertSound('Salut, lume', '<sigh>', 5).text).toBe('Salut <sigh>, lume');
    expect(insertSound('Salut', '<laugh>', 0)).toEqual({ text: '<laugh> Salut', cursor: 8 });
    expect(insertSound('Salut ', '<laugh>')).toEqual({ text: 'Salut <laugh> ', cursor: 14 });
    expect(insertSound('', '<laugh>').text).toBe('<laugh> ');
  });

  it('inserts at the cursor and keeps it after the tag for the next one', async () => {
    const user = userEvent.setup();
    render(<Harness lines={['Salut lume bună', 'A doua']} />);
    await user.click(field());
    field().setSelectionRange(5, 5);
    await add(user, 'pauză scurtă');
    expect(field()).toHaveValue('Salut <short pause> lume bună');
    expect(field()).toHaveFocus();
    await add(user, 'respirație');
    expect(field()).toHaveValue('Salut <short pause> <breath> lume bună');
    await user.keyboard('X');
    expect(field()).toHaveValue('Salut <short pause> <breath> Xlume bună');
  });

  it('keeps the selected words and appends when the cursor was never placed in that line', async () => {
    const user = userEvent.setup();
    render(<Harness lines={['Salut lume', 'A doua replică']} />);
    await add(user, 'oftat');
    expect(field()).toHaveValue('Salut lume <sigh> ');
    await user.click(field());
    field().setSelectionRange(0, 5);
    await add(user, 'râs');
    expect(field()).toHaveValue('Salut <laugh> lume <sigh> ');
    await user.click(screen.getByRole('button', { name: 'cealaltă replică' }));
    await add(user, 'oftat');
    expect(field()).toHaveValue('A doua replică <sigh> ');
  });
});
