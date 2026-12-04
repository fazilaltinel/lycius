export interface AgeDef {
  id: number;
  name: string;
  short: string;
}

export const AGES: AgeDef[] = [
  { id: 0, name: 'Ancient Age', short: 'I' },
  { id: 1, name: 'Classical Age', short: 'II' },
  { id: 2, name: 'Medieval Age', short: 'III' },
  { id: 3, name: 'Gunpowder Age', short: 'IV' },
  { id: 4, name: 'Enlightenment Age', short: 'V' },
  { id: 5, name: 'Industrial Age', short: 'VI' },
  { id: 6, name: 'Modern Age', short: 'VII' },
  { id: 7, name: 'Information Age', short: 'VIII' },
];
