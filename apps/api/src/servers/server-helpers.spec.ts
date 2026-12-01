import { filterWoaServers, matchesServerNameFilter } from './providers/server-filter';
import { calculatePlayerUtilization } from './utils/player-stats';

describe('server name filter', () => {
  it('matches case-insensitively', () => {
    expect(matchesServerNameFilter('THE WIZARDS OF ARK | The Island', 'The Wizards Of Ark')).toBe(
      true,
    );
    expect(matchesServerNameFilter('Wizards Wonderland', 'The Wizards Of Ark')).toBe(false);
  });

  it('filters collections by name or session name', () => {
    const filtered = filterWoaServers(
      [
        { name: 'The Wizards Of Ark - Ragnarok', sessionName: null },
        { name: 'Other Cluster', sessionName: 'Something else' },
      ],
      'The Wizards Of Ark',
    );
    expect(filtered).toHaveLength(1);
  });
});

describe('player utilisation', () => {
  it('handles missing and zero capacity safely', () => {
    expect(calculatePlayerUtilization(12, 70)).toBeCloseTo(0.1714, 4);
    expect(calculatePlayerUtilization(5, 0)).toBeNull();
    expect(calculatePlayerUtilization(null, 70)).toBeNull();
  });
});
