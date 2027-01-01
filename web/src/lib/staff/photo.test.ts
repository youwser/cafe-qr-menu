import { expect, it } from 'vitest';
import { fitInside } from './photo.ts';

it('shrinks to 800 px on the long side, keeps the shape, never enlarges', () => {
  expect(fitInside(4032, 3024)).toEqual({ w: 800, h: 600 });
  expect(fitInside(3024, 4032)).toEqual({ w: 600, h: 800 });
  expect(fitInside(300, 200)).toEqual({ w: 300, h: 200 });
  expect(fitInside(8000, 2)).toEqual({ w: 800, h: 1 });
});
