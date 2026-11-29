const copy = {
  en: {
    today: 'The shuttle is closed today.', now: 'The shuttle is closed now.', closed: 'The shuttle is closed.',
    again: ' It runs again {day} from {start} to {end}.', todayName: 'today', tomorrow: 'tomorrow',
  },
  es: {
    today: 'El autobús está cerrado hoy.', now: 'El autobús está cerrado ahora.', closed: 'El autobús está cerrado.',
    again: ' Vuelve a funcionar {day} de {start} a {end}', todayName: 'hoy', tomorrow: 'mañana',
  },
};

const dateInNewYork = now => {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(now));
  const get = type => parts.find(part => part.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
};

const formatTime = (time, spanish) => {
  const [hour, minute] = time.split(':').map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${spanish ? (hour < 12 ? 'a. m.' : 'p. m.') : (hour < 12 ? 'AM' : 'PM')}`;
};

export const closedMessage = (availability, language, now = Date.now()) => {
  const spanish = language?.toLowerCase().startsWith('es');
  const text = copy[spanish ? 'es' : 'en'];
  const reason = availability?.reason;
  const next = availability?.nextAvailable;
  const hasWindow = next?.date && next?.window?.start && next?.window?.end;
  const opening = reason === 'day_not_scheduled' ? text.today : reason === 'outside_hours' || hasWindow ? text.now : text.closed;
  if (!hasWindow) return opening;
  const today = dateInNewYork(now);
  const tomorrowDate = new Date(`${today}T12:00:00Z`);
  tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
  const tomorrow = tomorrowDate.toISOString().slice(0, 10);
  const weekday = new Intl.DateTimeFormat(spanish ? 'es' : 'en-US', { weekday: 'long', timeZone: 'America/New_York' }).format(new Date(`${next.date}T12:00:00Z`));
  const day = next.date === today ? text.todayName : next.date === tomorrow ? text.tomorrow : `${spanish ? 'el ' : ''}${weekday}`;
  return opening + text.again.replace('{day}', day).replace('{start}', formatTime(next.window.start, spanish)).replace('{end}', formatTime(next.window.end, spanish));
};
