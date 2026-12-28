export interface Migration {
  version: number;
  name: string;
  sql: string;
}

const files = import.meta.glob<string>('../../../../database/local/migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
});

export const migrations: Migration[] = Object.entries(files)
  .map(([path, sql]) => {
    const name = path.split('/').at(-1)!;
    return { version: Number(name.slice(0, 3)), name, sql };
  })
  .sort((a, b) => a.version - b.version);
