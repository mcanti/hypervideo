import { it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import CompareVersions from './CompareVersions.jsx';

it('shows selectable composition previews side by side', () => {
  const versions=[{id:'a',videoId:'video-a',prompt:'Prima'},{id:'b',videoId:'video-b',prompt:'A doua'}];
  const {container}=render(<CompareVersions versions={versions}/>);
  fireEvent.click(screen.getByText(/Compară versiuni/));
  const players=container.querySelectorAll('hyperframes-player');
  expect(players).toHaveLength(2);
  expect(players[0]).toHaveAttribute('src','/api/video/video-a/composition');
  expect(players[1]).toHaveAttribute('src','/api/video/video-b/composition');
});
