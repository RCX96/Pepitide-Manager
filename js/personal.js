import { db } from './state.js';
import { confirmDialog } from './ui.js';
import { save } from './util.js';

export function personalEntries(kind) {
  return (db.personalEntries || []).filter((entry) => entry.kind === kind);
}

export function storePersonalEntry(entry) {
  const previous = db.personalEntries || [];
  const updated = { ...entry, updatedAt: new Date().toISOString() };
  db.personalEntries = [...previous.filter((item) => item.id !== entry.id), updated];
  if (!save()) {
    db.personalEntries = previous;
    return false;
  }
  return true;
}

export async function deletePersonalEntry(id) {
  const entry = (db.personalEntries || []).find((item) => item.id === id);
  if (!entry || !(await confirmDialog('Excluir item', 'Confirma a exclusão deste item?'))) {
    return;
  }
  const previous = db.personalEntries;
  if (!previous.includes(entry)) {
    return;
  }
  const deleted = db.deleted;
  db.personalEntries = previous.filter((item) => item !== entry);
  db.deleted = [
    ...(deleted || []),
    {
      type: 'personalEntries',
      id,
      deletedAt: new Date(Math.max(Date.now(), Date.parse(entry.updatedAt) + 1)).toISOString(),
    },
  ];
  if (!save()) {
    db.personalEntries = previous;
    db.deleted = deleted;
    return false;
  }
  return true;
}
