/**
 * BE-04: el texto buscado se compara sin tildes ni mayúsculas, igual que
 * /projects/similar. En SQL la columna pasa por translate(lower(...)) y aquí
 * el término se normaliza de la misma forma.
 */
export function normalizeTerm(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Patrón LIKE "contiene", con los comodines del usuario escapados. */
export function likePattern(text: string): string {
  return `%${normalizeTerm(text).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
