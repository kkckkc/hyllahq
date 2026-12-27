import type { en } from './en';
import type { Translation } from './translation';

export const sv: Translation<typeof en> = {
  email: {
    invite: {
      subject: '{{inviter}} har bjudit in dig till {{workspace}}',
      title: 'Gå med i {{workspace}}',
      invited: '{{inviter}} har bjudit in dig till arbetsytan {{workspace}} i HyllaHQ.',
      validity:
        'Inbjudan gäller till {{date}} och kan användas en gång. Om du inte väntade dig den kan du tacka nej via länken eller bortse från det här meddelandet.',
      action: 'Visa inbjudan'
    },
    reset: {
      subject: 'Återställ ditt lösenord för HyllaHQ',
      title: 'Återställ ditt lösenord',
      validity:
        'Länken gäller i {{minutes, num}} minuter och bara en gång. Om du inte har bett om den kan du bortse från det här meddelandet: ditt lösenord är oförändrat.',
      action: 'Välj ett nytt lösenord'
    },
    notification: {
      why: 'Du får detta på grund av dina aviseringsinställningar. Ändra dem i din inkorg.',
      action: 'Öppna i HyllaHQ'
    },
    digest: {
      subject_one: 'Din dagliga sammanfattning: {{count, num}} avisering i {{workspace}}',
      subject_other: 'Din dagliga sammanfattning: {{count, num}} aviseringar i {{workspace}}',
      title: 'Vad som hänt i {{workspace}}',
      more_one: 'Och {{count, num}} avisering till i din inkorg.',
      more_other: 'Och {{count, num}} aviseringar till i din inkorg.',
      action: 'Öppna din inkorg'
    },
    changed: {
      subject: 'Ditt lösenord för HyllaHQ har ändrats',
      title: 'Ditt lösenord har ändrats',
      notYou:
        'Om det inte var du ska du återställa lösenordet nu och meddela din HyllaHQ-administratör.'
    }
  },
  passport: {
    codeLabel: 'En del av passet visas bara med en åtkomstkod. Ange din kod för att se den.',
    codeOpen: 'Öppna',
    codeRefused: 'Åtkomstkoden gäller inte för det här passet.'
  },
  notification: {
    mentioned: '{{user}} nämnde dig på {{record}}',
    replied: '{{user}} svarade om {{record}}',
    commentHidden: 'En kommentar som du inte längre kan se',
    rollbackTitle: 'Återställning av publicering avslutad',
    rollback_published: 'Leveransen för återställningen slutfördes.',
    rollback_partial: 'Några återställningsleveranser misslyckades.',
    rollback_failed: 'Leveransen för återställningen misslyckades.',
    releaseApproval: '”{{release}}” till {{channel}} väntar på ditt godkännande',
    releaseApprovalBody_one:
      'En återkommande publicering av {{count, num}} produkt är redo att skickas.',
    releaseApprovalBody_other:
      'En återkommande publicering av {{count, num}} produkter är redo att skickas.',
    recurring_published: '”{{name}}” publicerades enligt schema',
    recurring_partial: '”{{name}}” publicerades till några av sina mål',
    recurring_skipped: '”{{name}}” hoppades över den här gången',
    recurring_failed: 'Den återkommande ”{{name}}” misslyckades',
    recurring_paused: 'Den återkommande ”{{name}}” pausades',
    recurringSent_one: '{{count, num}} post skickades.',
    recurringSent_other: '{{count, num}} poster skickades.',
    recurringHeldBack_one: '{{count, num}} post hölls tillbaka.',
    recurringHeldBack_other: '{{count, num}} poster hölls tillbaka.',
    recurringReason_no_matches: 'Inga poster matchar kriterierna.',
    recurringReason_nothing_eligible: 'Ingen av de matchande posterna kan skickas.',
    recurringReason_unchanged: 'Inget har ändrats sedan den förra publicerade körningen.',
    recurringReason_waiting_unchanged:
      'Den förra publiceringen väntar fortfarande på godkännande, och inget har ändrats sedan den skapades.',
    recurringReason_in_progress: 'Den förra körningen håller fortfarande på att publiceras.',
    recurringReason_view_unavailable: 'Den sparade vyn som följs är borta eller delas inte längre.',
    recurringReason_broken_criteria:
      'Ett villkor för urvalet gäller något som är borta eller inte kan användas.',
    recurringReason_not_scored: 'Kanalen poängsätts inte på det här språket.',
    recurringReason_not_ready: 'Kriterierna frågar efter poster som inte är redo.',
    recurringReason_too_many_matches: 'Kriterierna matchar för många poster. Begränsa dem.',
    recurringReason_locale_gone: 'Kanalen har inte längre det valda språket.',
    recurringReason_no_targets: 'Inget av leveransmålen kan användas.',
    recurringReason_nothing_selected: 'Inget är valt att publicera.',
    recurringReason_not_connected: 'Den andra arbetsytan har avböjt eller kopplat från.',
    recurringReason_owner_access:
      'Ägaren får inte längre publicera. Någon som får det kan återuppta den och blir då dess ägare.',
    recurringReason_delivery: 'Publiceringen kunde inte levereras.',
    recurringReason_error: 'Den avbröts av ett fel.',

    someone: 'Någon',
    approver: 'En granskare',
    proposed: '{{user}} har föreslagit ändringar av {{record}}',
    approved: '{{user}} godkände dina ändringar av {{record}}',
    rejected: '{{user}} avslog dina ändringar av {{record}}',
    ruleProposed: 'Regeln ”{{rule}}” har föreslagit ändringar',
    ruleProposedBody: 'Förslagen väntar under Ändringar. Fler under dagen meddelas inte.',
    runProposed_one: '{{user}} har föreslagit ändringar av {{count, num}} post',
    runProposed_other: '{{user}} har föreslagit ändringar av {{count, num}} poster',
    runApproved_one: '{{user}} godkände dina ändringar av {{count, num}} post',
    runApproved_other: '{{user}} godkände dina ändringar av {{count, num}} poster',
    runRejected_one: '{{user}} avslog dina ändringar av {{count, num}} post',
    runRejected_other: '{{user}} avslog dina ändringar av {{count, num}} poster',
    runDone: '{{count, num}} avgjorda',
    runNotDone: '{{count, num}} väntar fortfarande',
    runHandledBody: 'De som fortfarande väntar visas med orsaken på sidan Jobb.',
    viewChanged: '”{{view}}”: {{changes}}, nu {{total, num}}',
    viewAdded: '{{count, num}} tillkom',
    viewRemoved: '{{count, num}} försvann',
    viewBody: 'Posterna i en sparad vy som du bevakar har ändrats.',
    rightsExpireToday: 'Rättigheterna till {{asset}} går ut i dag',
    rightsExpireIn_one: 'Rättigheterna till {{asset}} går ut om {{count, num}} dag',
    rightsExpireIn_other: 'Rättigheterna till {{asset}} går ut om {{count, num}} dagar',
    rightsExpiringBody:
      'Sista användningsdag är {{date}}. Därefter levereras resursen inte längre till kanalerna.',
    rightsExpired: 'Rättigheterna till {{asset}} har gått ut',
    rightsExpiredBody:
      'Sista användningsdag var {{date}}. Resursen hålls tillbaka från leverans till kanalerna.',
    assetMissing: '{{record}} har för få resurser i {{role}} för {{channel}}',
    assetMissingImages_one:
      '{{found, num}} av {{count, num}} obligatorisk bild kan skickas. Posten hålls tillbaka från kanalen tills den är länkad.',
    assetMissingImages_other:
      '{{found, num}} av {{count, num}} obligatoriska bilder kan skickas. Posten hålls tillbaka från kanalen tills det finns tillräckligt många.',
    assetMissingVideos_one:
      '{{found, num}} av {{count, num}} obligatorisk video kan skickas. Posten hålls tillbaka från kanalen tills den är länkad.',
    assetMissingVideos_other:
      '{{found, num}} av {{count, num}} obligatoriska videor kan skickas. Posten hålls tillbaka från kanalen tills det finns tillräckligt många.',
    assetMissingDocuments_one:
      '{{found, num}} av {{count, num}} obligatoriskt dokument kan skickas. Posten hålls tillbaka från kanalen tills det är länkat.',
    assetMissingDocuments_other:
      '{{found, num}} av {{count, num}} obligatoriska dokument kan skickas. Posten hålls tillbaka från kanalen tills det finns tillräckligt många.',
    documentMissing: '{{record}} saknar {{role}} för {{channel}}',
    documentMissingBody: 'Posten hålls tillbaka från kanalen tills dokumentet är länkat.',
    documentExpiresToday: '{{role}} för {{record}} går ut i dag',
    documentExpiresIn_one: '{{role}} för {{record}} går ut om {{count, num}} dag',
    documentExpiresIn_other: '{{role}} för {{record}} går ut om {{count, num}} dagar',
    documentExpiringBody:
      'Sista användningsdag är {{date}}. Därefter hålls posten tillbaka från {{channel}} om inget annat dokument ersätter det.',
    documentExpired: '{{role}} för {{record}} har gått ut',
    documentExpiredBody:
      'Sista användningsdag var {{date}}. Posten hålls tillbaka från {{channel}} tills ett giltigt dokument är länkat.',
    bulkFinished: '{{label}}: {{parts}}',
    bulkChanged_one: '{{count, num}} post ändrad',
    bulkChanged_other: '{{count, num}} poster ändrade',
    bulkProposed_one: '{{count, num}} föreslagen för granskning',
    bulkProposed_other: '{{count, num}} föreslagna för granskning',
    bulkSkipped: '{{count, num}} hoppades över',
    bulkFailedRecords: '{{count, num}} misslyckades',
    bulkFinishedBody: 'Se vad som ändrades och hoppades över på sidan Jobb.',
    bulkStopped: '{{label}} avbröts innan den var klar',
    bulkStoppedBody: 'Återuppta den på sidan Jobb för att genomföra resten.',
    jobFailed: '{{job}} misslyckades',
    jobFailedBody: 'Se vad som gick fel på sidan Jobb.',
    security_login_locked: 'Inloggningen för {{user}} har spärrats efter misslyckade försök',
    security_refresh_token_reused: 'En förbrukad inloggningsnyckel för {{user}} användes igen',
    security_api_token_new_location:
      'API-nyckeln {{token}} för {{user}} användes från en ny adress',
    securityFrom: 'Från {{ip}}. Se ändringsloggen.',
    securityBody: 'Se ändringsloggen.',
    auditExportReady_one: 'Export av ändringsloggen med {{count, num}} händelse är klar',
    auditExportReady_other: 'Export av ändringsloggen med {{count, num}} händelser är klar',
    auditExportReadyBody: 'Ladda ner den från ändringsloggen.',
    taxonomyNewVersion: 'Google har publicerat en ny version av sin taxonomi, {{version}}',
    taxonomyNewVersionBody:
      'Trädet {{tree}} har version {{current}}. Importera den nya versionen för att uppdatera.',
    channelRejected_one: '{{channel}} avvisade {{count, num}} post',
    channelRejected_other: '{{channel}} avvisade {{count, num}} poster',
    channelRejectedBody: 'Orsakerna visas på varje post.',
    signalKind_listing_status: 'annonsstatus',
    signalKind_rating: 'betyg',
    signalKind_review_count: 'antal recensioner',
    signalKind_search_rank: 'sökplacering',
    signalKind_return_rate: 'returandel',
    signalKind_content_score: 'innehållspoäng',
    signalStatus_live: 'aktiv',
    signalStatus_inactive: 'inaktiv',
    signalStatus_suppressed: 'dold',
    signalStatus_missing: 'saknas',
    signalAlert: '{{record}}: {{kind}} är {{value}} i {{channel}}',
    signalAlertChange: '{{record}}: {{kind}} gick från {{previous}} till {{value}} i {{channel}}',
    signalAlertBody: 'Öppna posten för att se hur den har utvecklats.',
    signalAlertMany_other: '{{count, num}} poster i {{channel}} har sämre {{kind}}',
    signalAlertManyBody: 'Öppna den första posten, eller filtrera postlistan på signalen.'
  },
  job: {
    approveRun: 'Godkänn {{count, num}} förslag: {{run}}',
    rejectRun: 'Avslå {{count, num}} förslag: {{run}}',
    auditExport: 'Export av ändringsloggen',
    taxonomyImport: 'Import av taxonomi',
    bulkAction: 'Massåtgärd',
    delivery: 'Leveransen',
    release: 'Publiceringen',
    recurring: 'Den återkommande körningen',
    workspacePublication: 'Publiceringen mellan arbetsytor',
    connector: 'Anslutningskörningen',
    translation: 'Översättningsjobbet',
    other: 'Bakgrundsjobbet',
    export: 'Export',
    import: 'Import',
    assetFetch: 'Filer till {{file}}',
    replace_one: 'Ersätt ”{{find}}” med ”{{replace}}” i {{count, num}} post',
    replace_other: 'Ersätt ”{{find}}” med ”{{replace}}” i {{count, num}} poster',
    set_one: 'Ange {{attribute}} för {{count, num}} post',
    set_other: 'Ange {{attribute}} för {{count, num}} poster',
    fillEmpty_one: 'Fyll i tomma {{attribute}} för {{count, num}} post',
    fillEmpty_other: 'Fyll i tomma {{attribute}} för {{count, num}} poster',
    aiGenerateContent_one: 'Generera innehåll för {{count, num}} post',
    aiGenerateContent_other: 'Generera innehåll för {{count, num}} poster',
    aiClassify_one: 'Föreslå klassificering för {{count, num}} post',
    aiClassify_other: 'Föreslå klassificering för {{count, num}} poster',
    aiExtract_one: 'Hämta attribut för {{count, num}} post',
    aiExtract_other: 'Hämta attribut för {{count, num}} poster',
    aiTagAssets_one: 'Föreslå taggar för {{count, num}} bild',
    aiTagAssets_other: 'Föreslå taggar för {{count, num}} bilder',
    undo: 'Ångra: {{label}}'
  }
};
