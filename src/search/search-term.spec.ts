import { likePattern, normalizeTerm } from './search-term';

describe('search-term', () => {
  it('quita tildes, mayúsculas y espacios de más', () => {
    expect(normalizeTerm('  Gestión   ÁGIL ')).toBe('gestion agil');
    expect(normalizeTerm('Diseño')).toBe('diseno');
  });

  it('con y sin tildes da el mismo patrón', () => {
    expect(likePattern('aplicación')).toBe(likePattern('aplicacion'));
  });

  it('escapa los comodines de LIKE', () => {
    expect(likePattern('100%_a\\b')).toBe('%100\\%\\_a\\\\b%');
  });
});
