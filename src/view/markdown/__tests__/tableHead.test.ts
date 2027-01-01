import { describe, expect, it } from 'vitest';
import { headShift } from '../tableHead';

describe('headShift', () => {
    it('does not move the header while the table top is on screen', () => {
        expect(headShift(100, 100, 800, 30)).toBe(0);
        expect(headShift(100, 250, 800, 30)).toBe(0);
    });

    it('moves the header down by how far the table top went above the view', () => {
        expect(headShift(100, 40, 800, 30)).toBe(60);
        expect(headShift(0, -500, 800, 30)).toBe(500);
    });

    it('stops at the last row, so the header leaves with the table', () => {
        expect(headShift(0, -790, 800, 30)).toBe(770);
        expect(headShift(0, -5000, 800, 30)).toBe(770);
    });

    it('never moves a header taller than its table', () => {
        expect(headShift(0, -50, 20, 30)).toBe(0);
    });
});
