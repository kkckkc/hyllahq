import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const jobs: Translation<typeof en.jobs> = {
  error: 'Fel',
  payload: 'Nyttolast',
  priority: '{{run}} · prioritet {{priority}}',
  worker: ' · arbetare {{worker_id}}',
  onlyAdministratorsCanSeeJobs: 'Bara administratörer kan se jobben.',
  jobServersRecurringSchedulesAnd:
    'Jobbservrar, återkommande scheman och körhistorik. Uppdateras med några sekunders mellanrum.',
  jobServers: 'Jobbservrar',
  noJobServerHasReported: 'Ingen jobbserver har rapporterat in.',
  server: 'Server',
  lastSeen: 'Senast sedd',
  available: 'Tillgänglig',
  unavailable: 'Otillgänglig',
  schedules: 'Scheman',
  thereAreNoSchedules: 'Det finns inga scheman.',
  runs: 'Körningar',
  priority2: 'Prioritet',
  nextRun: 'Nästa körning',
  enabled: 'Aktiverat',
  enabled2: '{{schedule}} aktiverat',
  runNow: 'Kör nu',
  anyStatus: 'Alla statusar',
  anyType: 'Alla typer',
  planned: 'Planerad',
  attempts: 'Försök',
  duration: 'Tidsåtgång',
  noRunsMatch: 'Inga körningar matchar.',
  nothingHasRunYet: 'Inget har körts ännu.',
  cancelRun: 'Avbryt körningen',
  stopTheRunningRunWork:
    'Stoppa den pågående körningen av {{job_type}}? Sparat arbete behålls och den kan återupptas.',
  everyHours_one: 'Varje timme',
  everyHours_other: 'Var {{count, num}}:e timme',
  everyMinutes_one: 'Varje minut',
  everyMinutes_other: 'Var {{count, num}}:e minut',
  dailyAt: 'Dagligen kl. {{time}} UTC',
  weeklyAt: '{{day}} kl. {{time}} UTC',
  progressUnchanged: '{{progress}} ({{unchanged}} oförändrade)',
  cancelQueuedRun: 'Avbryt den köade körningen av {{job_type}}?'
};
