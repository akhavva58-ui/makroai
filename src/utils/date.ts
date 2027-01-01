import type { MealCategory } from '@/types/nutrition';

const TR_MONTHS_SHORT = [
  'Oca',
  'Şub',
  'Mar',
  'Nis',
  'May',
  'Haz',
  'Tem',
  'Ağu',
  'Eyl',
  'Eki',
  'Kas',
  'Ara',
];

const TR_DAYS_SHORT = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Returns YYYY-MM-DD in the user's local timezone (never UTC slice). */
export function getLocalDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function isValidDateString(dateStr: string): boolean {
  if (!DATE_PATTERN.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const candidate = new Date(y, m - 1, d, 12, 0, 0, 0);
  return (
    candidate.getFullYear() === y &&
    candidate.getMonth() === m - 1 &&
    candidate.getDate() === d
  );
}

/** Parses YYYY-MM-DD at local noon to prevent DST boundary shifts. */
export function parseLocalDateString(dateStr: string): Date {
  if (!isValidDateString(dateStr)) {
    return new Date();
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

export function shiftLocalDate(dateStr: string, deltaDays: number): string {
  const dt = parseLocalDateString(dateStr);
  dt.setDate(dt.getDate() + deltaDays);
  return getLocalDateString(dt);
}

export function formatTurkishDateLabel(
  dateStr: string,
  referenceToday: string = getLocalDateString()
): string {
  const dt = parseLocalDateString(dateStr);
  const day = dt.getDate();
  const month = TR_MONTHS_SHORT[dt.getMonth()] ?? '';

  if (dateStr === referenceToday) {
    return `Bugün (${day} ${month})`;
  }
  if (dateStr === shiftLocalDate(referenceToday, -1)) {
    return `Dün (${day} ${month})`;
  }
  if (dateStr === shiftLocalDate(referenceToday, 1)) {
    return `Yarın (${day} ${month})`;
  }

  const weekday = TR_DAYS_SHORT[dt.getDay()] ?? '';
  return `${day} ${month} ${weekday}`.trim();
}

export function formatTurkishTime(isoString: string): string {
  const dt = new Date(isoString);
  if (Number.isNaN(dt.getTime())) return '--:--';
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function getDefaultMealCategoryForHour(
  hour: number = new Date().getHours()
): MealCategory {
  if (hour >= 6 && hour <= 10) return 'kahvalti';
  if (hour >= 11 && hour <= 15) return 'ogle';
  if (hour >= 17 && hour <= 21) return 'aksam';
  return 'ara_ogun';
}
