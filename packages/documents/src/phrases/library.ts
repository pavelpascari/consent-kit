/**
 * consent-kit's phrase library: every sentence the document generator can write.
 *
 * NOT LEGAL ADVICE. Every phrase here was drafted by a non-lawyer and is a `draft` until a
 * review is recorded in `reviews.ts` (see `recordReview`). Editing a text changes its content
 * hash and so invalidates its review automatically.
 *
 * Rules for editing:
 *  - The id is stable. Never reuse an id for a different meaning; add a new one.
 *  - `{name}` is a placeholder. EN and DE must use exactly the same placeholders
 *    (the EN text defines the typed parameters of the phrase).
 *  - `note` tells the reviewer where the phrase appears. It is never printed in a document.
 *  - State nothing the registry does not declare. Where a document needs a fact the registry
 *    does not hold, add a registry field for it instead of a sentence.
 */
export interface PhraseDefinition {
  en: string;
  de: string;
  note: string;
}

export const PHRASES = {
  // --- Shared ---------------------------------------------------------------------------------
  'common.unreviewed_stamp': {
    en: 'Unreviewed draft: this document contains {count} generated text passage(s) that have not been legally reviewed. Do not publish it without review.',
    de: 'Ungeprüfter Entwurf: Dieses Dokument enthält {count} generierte Textbaustein(e), die noch nicht rechtlich geprüft wurden. Bitte nicht ohne Prüfung veröffentlichen.',
    note: 'Banner at the top of every document that uses at least one unreviewed phrase. Addressed to the site operator.',
  },
  'common.required_slot': {
    en: 'TODO (required information missing): {what}',
    de: 'TODO (erforderliche Angabe fehlt): {what}',
    note: 'Marker printed where the registry lacks a statement the validator requires (only for a registry that was not validated). Addressed to the site operator.',
  },
  'common.version_footer': {
    en: 'Version of this document (policy hash): {hash}',
    de: 'Version dieses Dokuments (Policy-Hash): {hash}',
    note: 'Footer of every Markdown document.',
  },
  'common.revision': {
    en: 'Revision: {revision}',
    de: 'Revision: {revision}',
    note: 'Footer, when a revision number is known.',
  },
  'common.generated_at': {
    en: 'As of: {date}',
    de: 'Stand: {date}',
    note: 'Footer, when a date is passed in.',
  },
  'common.not_declared': {
    en: 'not declared',
    de: 'nicht angegeben',
    note: 'Table cell for information the registry does not hold.',
  },
  'common.none': { en: 'none', de: 'keine', note: 'Table cell: an empty list.' },
  'common.yes': { en: 'Yes', de: 'Ja', note: 'Table cell.' },
  'common.no': { en: 'No', de: 'Nein', note: 'Table cell.' },
  'common.contact': { en: 'Contact: {contact}', de: 'Kontakt: {contact}', note: 'Controller block.' },
  'common.or': { en: ' or ', de: ' oder ', note: 'Joins the last two items of a list of alternatives, with its spaces.' },

  // --- Lawful bases (Art. 6(1) GDPR) ------------------------------------------------------------
  'basis.consent': {
    en: 'Consent (Art. 6(1)(a) GDPR)',
    de: 'Einwilligung (Art. 6 Abs. 1 lit. a DSGVO)',
    note: 'Name of the lawful basis; heading in the privacy policy, cell in tables.',
  },
  'basis.contract': {
    en: 'Performance of a contract or steps prior to entering into a contract (Art. 6(1)(b) GDPR)',
    de: 'Erfüllung eines Vertrags oder Durchführung vorvertraglicher Maßnahmen (Art. 6 Abs. 1 lit. b DSGVO)',
    note: 'Name of the lawful basis.',
  },
  'basis.legal_obligation': {
    en: 'Compliance with a legal obligation (Art. 6(1)(c) GDPR)',
    de: 'Erfüllung einer rechtlichen Verpflichtung (Art. 6 Abs. 1 lit. c DSGVO)',
    note: 'Name of the lawful basis.',
  },
  'basis.vital_interests': {
    en: 'Protection of vital interests (Art. 6(1)(d) GDPR)',
    de: 'Schutz lebenswichtiger Interessen (Art. 6 Abs. 1 lit. d DSGVO)',
    note: 'Name of the lawful basis.',
  },
  'basis.public_task': {
    en: 'Performance of a task carried out in the public interest or in the exercise of official authority (Art. 6(1)(e) GDPR)',
    de: 'Wahrnehmung einer Aufgabe, die im öffentlichen Interesse liegt oder in Ausübung öffentlicher Gewalt erfolgt (Art. 6 Abs. 1 lit. e DSGVO)',
    note: 'Name of the lawful basis.',
  },
  'basis.legitimate_interest': {
    en: 'Legitimate interests (Art. 6(1)(f) GDPR)',
    de: 'Berechtigtes Interesse (Art. 6 Abs. 1 lit. f DSGVO)',
    note: 'Name of the lawful basis.',
  },
  'basis.consent.explanation': {
    en: 'We process the following data only if you have given your consent. You can withdraw your consent at any time; see the section on withdrawing your consent.',
    de: 'Die folgenden Daten verarbeiten wir nur, wenn Sie eingewilligt haben. Sie können Ihre Einwilligung jederzeit widerrufen; siehe den Abschnitt zum Widerruf Ihrer Einwilligung.',
    note: 'Privacy policy, first paragraph under the heading for purposes based on consent.',
  },
  'basis.contract.explanation': {
    en: 'We process the following data because it is necessary to perform a contract with you or to take steps at your request before entering into a contract.',
    de: 'Die folgenden Daten verarbeiten wir, weil dies für die Erfüllung eines Vertrags mit Ihnen oder zur Durchführung vorvertraglicher Maßnahmen auf Ihre Anfrage erforderlich ist.',
    note: 'Privacy policy, first paragraph under the heading for purposes based on contract.',
  },
  'basis.legal_obligation.explanation': {
    en: 'We process the following data because it is necessary to comply with a legal obligation to which we are subject.',
    de: 'Die folgenden Daten verarbeiten wir, weil dies zur Erfüllung einer rechtlichen Verpflichtung erforderlich ist, der wir unterliegen.',
    note: 'Privacy policy, first paragraph under the heading for purposes based on a legal obligation.',
  },
  'basis.vital_interests.explanation': {
    en: 'We process the following data because it is necessary to protect the vital interests of a person.',
    de: 'Die folgenden Daten verarbeiten wir, weil dies erforderlich ist, um lebenswichtige Interessen einer Person zu schützen.',
    note: 'Privacy policy, first paragraph under the heading for purposes based on vital interests.',
  },
  'basis.public_task.explanation': {
    en: 'We process the following data because it is necessary for the performance of a task carried out in the public interest or in the exercise of official authority vested in us.',
    de: 'Die folgenden Daten verarbeiten wir, weil dies für die Wahrnehmung einer Aufgabe erforderlich ist, die im öffentlichen Interesse liegt oder in Ausübung öffentlicher Gewalt erfolgt, die uns übertragen wurde.',
    note: 'Privacy policy, first paragraph under the heading for purposes based on a public task.',
  },
  'basis.legitimate_interest.explanation': {
    en: 'We process the following data on the basis of our legitimate interests. The interest we pursue is stated for each purpose. You have the right to object to this processing; see the section on your rights.',
    de: 'Die folgenden Daten verarbeiten wir auf Grundlage unseres berechtigten Interesses. Das jeweils verfolgte Interesse ist beim Zweck angegeben. Sie haben das Recht, dieser Verarbeitung zu widersprechen; siehe den Abschnitt zu Ihren Rechten.',
    note: 'Privacy policy, first paragraph under the heading for purposes based on legitimate interests.',
  },

  // --- Privacy policy ---------------------------------------------------------------------------
  'policy.title': { en: 'Privacy policy', de: 'Datenschutzerklärung', note: 'Document title.' },
  'policy.controller.heading': { en: 'Controller', de: 'Verantwortlicher', note: 'Section heading (Art. 13(1)(a) GDPR). Also used in the record of processing activities.' },
  'policy.controller.body': {
    en: 'The controller responsible for processing your personal data within the meaning of the General Data Protection Regulation (GDPR) is:',
    de: 'Verantwortlicher für die Verarbeitung Ihrer personenbezogenen Daten im Sinne der Datenschutz-Grundverordnung (DSGVO) ist:',
    note: 'Privacy policy, followed by the controller name, address and contact from the registry.',
  },
  'policy.representative.heading': {
    en: 'Representative in the European Union (Art. 27 GDPR)',
    de: 'Vertreter in der Europäischen Union (Art. 27 DSGVO)',
    note: 'Section heading; printed only when the registry declares `controller.euRepresentative`, whose name, address and contact follow.',
  },
  'policy.dpo.heading': { en: 'Data protection officer', de: 'Datenschutzbeauftragter', note: 'Section heading (Art. 13(1)(b) GDPR); printed when the registry names a data protection officer (`controller.dpo`), whose name and contact follow.' },
  'policy.purposes.heading': {
    en: 'Purposes and legal bases of processing',
    de: 'Zwecke und Rechtsgrundlagen der Verarbeitung',
    note: 'Section heading (Art. 13(1)(c) GDPR).',
  },
  'policy.purposes.intro': {
    en: 'We process personal data for the purposes listed below. They are grouped by legal basis.',
    de: 'Wir verarbeiten personenbezogene Daten zu den nachfolgend aufgeführten Zwecken. Sie sind nach Rechtsgrundlage gegliedert.',
    note: 'Privacy policy, first paragraph of the purposes section.',
  },
  'policy.purpose.data_categories': { en: 'Categories of data', de: 'Datenkategorien', note: 'Label of a list item under each purpose; also a table header.' },
  'policy.purpose.retention': { en: 'Storage period', de: 'Speicherdauer', note: 'Label of a list item under each purpose (Art. 13(2)(a) GDPR).' },
  'policy.purpose.recipients': { en: 'Recipients', de: 'Empfänger', note: 'Label of a list item under each purpose; also a table header.' },
  'policy.purpose.legitimate_interest': {
    en: 'Legitimate interest pursued',
    de: 'Verfolgtes berechtigtes Interesse',
    note: 'Label of a list item under each purpose based on legitimate interests (Art. 13(1)(d) GDPR). The value is the purpose\'s `legitimateInterest` from the registry.',
  },
  'policy.recipients.heading': {
    en: 'Recipients and processors',
    de: 'Empfänger und Auftragsverarbeiter',
    note: 'Section heading (Art. 13(1)(e) GDPR).',
  },
  'policy.recipients.intro': {
    en: 'We use the following service providers, which receive personal data for the purposes stated.',
    de: 'Wir setzen die folgenden Dienstleister ein, die personenbezogene Daten zu den genannten Zwecken erhalten.',
    note: 'Privacy policy and processor list, before the table of processors. Deliberately does not say that every provider is a processor under Art. 28: the role of each is in the table of the processor list.',
  },
  'policy.recipients.none': {
    en: 'We currently do not pass personal data to any service provider.',
    de: 'Derzeit geben wir keine personenbezogenen Daten an Dienstleister weiter.',
    note: 'Printed when the registry declares no third-party processor.',
  },
  'policy.transfers.heading': {
    en: 'Transfers to third countries',
    de: 'Übermittlung in Drittländer',
    note: 'Section heading (Art. 13(1)(f) GDPR).',
  },
  'policy.transfers.none': {
    en: 'None of the service providers listed above is located outside the European Union (EU) or the European Economic Area (EEA).',
    de: 'Keiner der oben genannten Dienstleister hat seinen Sitz außerhalb der Europäischen Union (EU) oder des Europäischen Wirtschaftsraums (EWR).',
    note: 'Printed when every declared processor has an EU/EEA country code.',
  },
  'policy.transfers.intro': {
    en: 'The following service providers are located in a country outside the European Union (EU) and the European Economic Area (EEA). The transfer is based on the safeguard stated for each of them.',
    de: 'Die folgenden Dienstleister haben ihren Sitz in einem Land außerhalb der Europäischen Union (EU) und des Europäischen Wirtschaftsraums (EWR). Die Übermittlung stützt sich auf die jeweils angegebene Garantie.',
    note: 'Printed before the list of processors outside the EU/EEA.',
  },
  'policy.transfers.item': {
    en: '{processor}, {country}: {mechanism}',
    de: '{processor}, {country}: {mechanism}',
    note: 'One list item per processor outside the EU/EEA. {mechanism} is one of the transfer.* phrases.',
  },
  'policy.transfers.copy': {
    en: 'You can obtain a copy of these safeguards by contacting us at {contact}.',
    de: 'Eine Kopie dieser Garantien erhalten Sie auf Anfrage unter {contact}.',
    note: 'After the list of third-country transfers (Art. 13(1)(f) GDPR).',
  },
  'policy.cookies.heading': {
    en: 'Cookies and similar technologies',
    de: 'Cookies und ähnliche Technologien',
    note: 'Section heading.',
  },
  'policy.cookies.body': {
    en: 'This website uses cookies and similar technologies, such as browser storage, scripts and embedded content. Technologies that serve a purpose based on consent are only used after you have agreed to that purpose.',
    de: 'Diese Website verwendet Cookies und ähnliche Technologien, etwa den Speicher Ihres Browsers, Skripte und eingebettete Inhalte. Technologien, die einem Zweck dienen, der auf Ihrer Einwilligung beruht, werden erst eingesetzt, nachdem Sie diesem Zweck zugestimmt haben.',
    note: 'Privacy policy, cookies section. Deliberately cites no national cookie law.',
  },
  'policy.cookies.link': {
    en: 'They are listed with their purpose and duration here: {link}.',
    de: 'Sie sind mit Zweck und Speicherdauer hier aufgeführt: {link}.',
    note: 'Privacy policy; {link} is a Markdown link to the cookie and storage table.',
  },
  'policy.rights.heading': { en: 'Your rights', de: 'Ihre Rechte', note: 'Section heading (Art. 13(2)(b) GDPR).' },
  'policy.rights.intro': {
    en: 'Under the GDPR you have the following rights with regard to your personal data, subject to the conditions set out in the provisions cited:',
    de: 'Nach der DSGVO stehen Ihnen in Bezug auf Ihre personenbezogenen Daten folgende Rechte zu, jeweils unter den in den genannten Vorschriften geregelten Voraussetzungen:',
    note: 'Privacy policy, before the list of rights.',
  },
  'right.access': {
    en: 'the right of access to your personal data (Art. 15 GDPR)',
    de: 'das Recht auf Auskunft über Ihre personenbezogenen Daten (Art. 15 DSGVO)',
    note: 'List item under "Your rights".',
  },
  'right.rectification': {
    en: 'the right to rectification of inaccurate data (Art. 16 GDPR)',
    de: 'das Recht auf Berichtigung unrichtiger Daten (Art. 16 DSGVO)',
    note: 'List item under "Your rights".',
  },
  'right.erasure': {
    en: 'the right to erasure (Art. 17 GDPR)',
    de: 'das Recht auf Löschung (Art. 17 DSGVO)',
    note: 'List item under "Your rights".',
  },
  'right.restriction': {
    en: 'the right to restriction of processing (Art. 18 GDPR)',
    de: 'das Recht auf Einschränkung der Verarbeitung (Art. 18 DSGVO)',
    note: 'List item under "Your rights".',
  },
  'right.portability': {
    en: 'the right to data portability (Art. 20 GDPR)',
    de: 'das Recht auf Datenübertragbarkeit (Art. 20 DSGVO)',
    note: 'List item under "Your rights".',
  },
  'right.objection': {
    en: 'the right to object, on grounds relating to your particular situation, to processing based on Art. 6(1)(e) or (f) GDPR (Art. 21 GDPR)',
    de: 'das Recht, aus Gründen, die sich aus Ihrer besonderen Situation ergeben, einer Verarbeitung zu widersprechen, die auf Art. 6 Abs. 1 lit. e oder f DSGVO beruht (Art. 21 DSGVO)',
    note: 'List item under "Your rights".',
  },
  'right.withdraw': {
    en: 'the right to withdraw a consent you have given at any time (Art. 7(3) GDPR)',
    de: 'das Recht, eine erteilte Einwilligung jederzeit zu widerrufen (Art. 7 Abs. 3 DSGVO)',
    note: 'List item under "Your rights".',
  },
  'right.complaint': {
    en: 'the right to lodge a complaint with a supervisory authority (Art. 77 GDPR)',
    de: 'das Recht auf Beschwerde bei einer Aufsichtsbehörde (Art. 77 DSGVO)',
    note: 'List item under "Your rights".',
  },
  'policy.rights.exercise': {
    en: 'To exercise your rights, contact us at {contact}.',
    de: 'Zur Ausübung Ihrer Rechte wenden Sie sich an {contact}.',
    note: 'After the list of rights. {contact} is the controller contact from the registry.',
  },
  'policy.rights.form': {
    en: 'You can also send a request for {types} through our request form: {link}. We keep a record of each request for {retention} after it is closed, to be able to show that and how we answered it.',
    de: 'Einen Antrag auf {types} können Sie auch über unser Antragsformular stellen: {link}. Wir bewahren jeden Antrag nach seinem Abschluss {retention} lang auf, um nachweisen zu können, dass und wie wir ihn beantwortet haben.',
    note: 'After "To exercise your rights…", only when the registry has `subjectRequests`. {types} is a list of `subject_request.type_phrase.*` joined with `common.or`; {link} the form; {retention} the section\'s retention.',
  },
  'policy.withdraw.heading': {
    en: 'Withdrawing your consent',
    de: 'Widerruf Ihrer Einwilligung',
    note: 'Section heading (Art. 13(2)(c) GDPR).',
  },
  'policy.withdraw.body': {
    en: 'You can withdraw a consent you have given at any time with effect for the future. The withdrawal does not affect the lawfulness of processing carried out before it (Art. 7(3) GDPR). To withdraw, change your choice in the privacy settings of this website or contact us at {contact}.',
    de: 'Sie können eine erteilte Einwilligung jederzeit mit Wirkung für die Zukunft widerrufen. Die Rechtmäßigkeit der bis zum Widerruf erfolgten Verarbeitung bleibt davon unberührt (Art. 7 Abs. 3 DSGVO). Zum Widerruf ändern Sie Ihre Auswahl in den Datenschutz-Einstellungen dieser Website oder wenden Sie sich an {contact}.',
    note: 'Privacy policy, printed when at least one purpose is based on consent.',
  },
  'policy.withdraw.purposes': {
    en: 'This applies to the following purposes:',
    de: 'Dies betrifft folgende Zwecke:',
    note: 'Before the list of consent-based purposes.',
  },
  'policy.withdraw.receipts': {
    en: 'When you make or change a choice in the privacy settings of this website, we keep a record of it as proof of your consent: the random identifier of your choice that is stored in your browser, which of the purposes above you accepted or refused, the version of this privacy information and the time of your choice.',
    de: 'Wenn Sie in den Datenschutz-Einstellungen dieser Website eine Auswahl treffen oder ändern, bewahren wir einen Nachweis darüber auf: die zufällige Kennung Ihrer Auswahl, die in Ihrem Browser gespeichert ist, welche der oben genannten Zwecke Sie angenommen oder abgelehnt haben, die Version dieser Datenschutzinformationen und den Zeitpunkt Ihrer Auswahl.',
    note: 'Privacy policy, after the list of consent-based purposes, when the registry declares receipts.endpoint (each decision is sent there as a consent receipt). Not printed when the registry opts out of receipts.',
  },
  'policy.withdraw.none': {
    en: 'We currently do not process any data on the basis of consent.',
    de: 'Derzeit verarbeiten wir keine Daten auf Grundlage einer Einwilligung.',
    note: 'Printed when the registry has no consent-based purpose.',
  },
  'policy.complaint.heading': {
    en: 'Right to lodge a complaint with a supervisory authority',
    de: 'Beschwerderecht bei einer Aufsichtsbehörde',
    note: 'Section heading (Art. 13(2)(d) GDPR).',
  },
  'policy.complaint.body': {
    en: 'You have the right to lodge a complaint with a data protection supervisory authority, in particular in the Member State of your habitual residence, your place of work or the place of the alleged infringement (Art. 77 GDPR).',
    de: 'Sie haben das Recht, sich bei einer Datenschutz-Aufsichtsbehörde zu beschweren, insbesondere in dem Mitgliedstaat Ihres gewöhnlichen Aufenthaltsorts, Ihres Arbeitsplatzes oder des Orts des mutmaßlichen Verstoßes (Art. 77 DSGVO).',
    note: 'Privacy policy; followed by `policy.complaint.authority` and the authority the registry names.',
  },
  'policy.adm.heading': {
    en: 'Automated decision-making, including profiling (Art. 22 GDPR)',
    de: 'Automatisierte Entscheidungsfindung einschließlich Profiling (Art. 22 DSGVO)',
    note: 'Section heading (Art. 13(2)(f) GDPR). The body follows from `automatedDecisionMaking` of the purposes.',
  },
  'policy.provision.heading': {
    en: 'Whether you are required to provide data',
    de: 'Erforderlichkeit der Bereitstellung Ihrer Daten',
    note: 'Section heading (Art. 13(2)(e) GDPR). Printed when the registry has collection points; followed by a table of their fields.',
  },

  'policy.purpose.special_categories': {
    en: 'Of these, special categories of personal data (Art. 9 GDPR)',
    de: 'Davon besondere Kategorien personenbezogener Daten (Art. 9 DSGVO)',
    note: 'Label of a list item under a purpose that uses a data category the registry flags `special: true`; the value lists those categories.',
  },
  'policy.complaint.authority': {
    en: 'The supervisory authority responsible for us is:',
    de: 'Die für uns zuständige Aufsichtsbehörde ist:',
    note: 'Privacy policy, after `policy.complaint.body`; followed by name, address and website of `controller.supervisoryAuthority`.',
  },
  'policy.adm.none': {
    en: 'We do not use automated decision-making, including profiling, within the meaning of Art. 22 GDPR.',
    de: 'Eine automatisierte Entscheidungsfindung einschließlich Profiling im Sinne des Art. 22 DSGVO findet bei uns nicht statt.',
    note: 'Printed when every purpose in the registry declares `automatedDecisionMaking: false`.',
  },
  'policy.adm.intro': {
    en: 'We use automated decision-making, including profiling, within the meaning of Art. 22 GDPR for the following purposes:',
    de: 'Für die folgenden Zwecke setzen wir eine automatisierte Entscheidungsfindung einschließlich Profiling im Sinne des Art. 22 DSGVO ein:',
    note: 'Printed before the purposes that declare `automatedDecisionMaking` with a logic and consequences.',
  },
  'policy.adm.none_other': {
    en: 'We do not use it for any other purpose.',
    de: 'Für andere Zwecke setzen wir sie nicht ein.',
    note: 'After the purposes with automated decision-making, when every other purpose declares `automatedDecisionMaking: false`.',
  },
  'policy.adm.logic': { en: 'Logic involved', de: 'Involvierte Logik', note: 'Label of a list item (Art. 13(2)(f) GDPR); the value is the registry text.' },
  'policy.adm.consequences': {
    en: 'Significance and envisaged consequences',
    de: 'Tragweite und angestrebte Auswirkungen',
    note: 'Label of a list item (Art. 13(2)(f) GDPR); the value is the registry text.',
  },
  'policy.provision.intro': {
    en: 'The table shows, for the information we ask you for, whether providing it is required by law or by contract or is voluntary, and what happens if you do not provide it.',
    de: 'Die Tabelle zeigt für die Angaben, um die wir Sie bitten, ob die Bereitstellung gesetzlich oder vertraglich vorgeschrieben oder freiwillig ist und welche Folgen die Nichtbereitstellung hat.',
    note: 'Privacy policy, before the table of collection-point fields (Art. 13(2)(e) GDPR).',
  },
  'provision.statutory': { en: 'Required by law', de: 'Gesetzlich vorgeschrieben', note: 'Field `provision: statutory`.' },
  'provision.contractual': {
    en: 'Required by contract, or necessary to enter into a contract',
    de: 'Vertraglich vorgeschrieben oder für einen Vertragsabschluss erforderlich',
    note: 'Field `provision: contractual`.',
  },
  'provision.voluntary': { en: 'Voluntary', de: 'Freiwillig', note: 'Field `provision: voluntary`.' },
  'role.processor': { en: 'Processor (Art. 28 GDPR)', de: 'Auftragsverarbeiter (Art. 28 DSGVO)', note: 'Processor `role: processor`, which is also the default.' },
  'role.independent_controller': {
    en: 'Independent controller',
    de: 'Eigenständiger Verantwortlicher',
    note: 'Processor `role: independent_controller`: the recipient decides on purposes and means itself.',
  },
  'role.joint_controller': { en: 'Joint controller (Art. 26 GDPR)', de: 'Gemeinsam Verantwortlicher (Art. 26 DSGVO)', note: 'Processor `role: joint_controller`.' },

  // --- Missing registry statements: what the operator is asked for ----------------------------------
  'slot.dpo': {
    en: 'contact details of the data protection officer, where one has been designated (Art. 13(1)(b) GDPR)',
    de: 'Kontaktdaten des Datenschutzbeauftragten, sofern einer benannt ist (Art. 13 Abs. 1 lit. b DSGVO)',
    note: 'Inside the TODO marker printed when the registry does not state this (formerly the `dpo` slot).',
  },
  'slot.supervisory_authority': {
    en: 'name and contact details of the competent supervisory authority',
    de: 'Name und Kontaktdaten der zuständigen Aufsichtsbehörde',
    note: 'Inside the TODO marker printed when the registry does not state this (formerly the `supervisory_authority` slot).',
  },
  'slot.automated_decision_making': {
    en: 'whether automated decision-making, including profiling, takes place and, if so, meaningful information about the logic involved and the significance and envisaged consequences (Art. 13(2)(f) GDPR)',
    de: 'ob eine automatisierte Entscheidungsfindung einschließlich Profiling stattfindet und, falls ja, aussagekräftige Informationen über die involvierte Logik sowie die Tragweite und die angestrebten Auswirkungen (Art. 13 Abs. 2 lit. f DSGVO)',
    note: 'Inside the TODO marker printed when the registry does not state this (formerly the `automated_decision_making` slot).',
  },
  'slot.provision_requirement': {
    en: 'whether providing the data is a statutory or contractual requirement or necessary to enter into a contract, whether you are obliged to provide it, and the possible consequences of not providing it (Art. 13(2)(e) GDPR)',
    de: 'ob die Bereitstellung der Daten gesetzlich oder vertraglich vorgeschrieben oder für einen Vertragsabschluss erforderlich ist, ob Sie zur Bereitstellung verpflichtet sind und welche möglichen Folgen die Nichtbereitstellung hätte (Art. 13 Abs. 2 lit. e DSGVO)',
    note: 'Inside the TODO marker printed when the registry does not state this (formerly the `provision_requirement` slot).',
  },
  'slot.legitimate_interest': {
    en: 'the legitimate interest pursued with the purpose “{purpose}” (Art. 13(1)(d) GDPR)',
    de: 'das mit dem Zweck „{purpose}“ verfolgte berechtigte Interesse (Art. 13 Abs. 1 lit. d DSGVO)',
    note: 'Inside the TODO marker printed when the registry does not state this (formerly the `legitimate_interest.<purpose id>` slot).',
  },
  'slot.data_subjects': {
    en: 'categories of data subjects for the purpose “{purpose}” (Art. 30(1)(c) GDPR)',
    de: 'Kategorien betroffener Personen für den Zweck „{purpose}“ (Art. 30 Abs. 1 lit. c DSGVO)',
    note: 'Inside the TODO marker printed when the registry does not state this (formerly the `data_subjects.<purpose id>` slot).',
  },
  'slot.security_measures': {
    en: 'general description of the technical and organisational security measures (Art. 30(1)(g) GDPR)',
    de: 'allgemeine Beschreibung der technischen und organisatorischen Maßnahmen (Art. 30 Abs. 1 lit. g DSGVO)',
    note: 'Inside the TODO marker printed when the registry does not state this (formerly the `security_measures` slot).',
  },
  'slot.imprint_address': {
    en: 'the postal address at which the provider is established (§ 5(1) no. 1 DDG)',
    de: 'die Anschrift, unter der der Anbieter niedergelassen ist (§ 5 Abs. 1 Nr. 1 DDG)',
    note: 'Inside the TODO marker printed in the imprint when the registry has no `controller.address` (only for a registry that was not validated).',
  },

  // --- Transfers ----------------------------------------------------------------------------------
  'transfer.adequacy': {
    en: 'adequacy decision of the European Commission (Art. 45 GDPR)',
    de: 'Angemessenheitsbeschluss der Europäischen Kommission (Art. 45 DSGVO)',
    note: 'Transfer mechanism `adequacy`.',
  },
  'transfer.dpf': {
    en: 'adequacy decision of the European Commission for the EU-U.S. Data Privacy Framework (Art. 45 GDPR)',
    de: 'Angemessenheitsbeschluss der Europäischen Kommission zum EU-US-Datenschutzrahmen (EU-U.S. Data Privacy Framework, Art. 45 DSGVO)',
    note: 'Transfer mechanism `dpf`.',
  },
  'transfer.scc': {
    en: 'standard data protection clauses adopted by the European Commission (Art. 46(2)(c) GDPR)',
    de: 'Standarddatenschutzklauseln der Europäischen Kommission (Art. 46 Abs. 2 lit. c DSGVO)',
    note: 'Transfer mechanism `scc`.',
  },
  'transfer.bcr': {
    en: 'binding corporate rules (Art. 46(2)(b) and Art. 47 GDPR)',
    de: 'verbindliche interne Datenschutzvorschriften (Art. 46 Abs. 2 lit. b, Art. 47 DSGVO)',
    note: 'Transfer mechanism `bcr`.',
  },
  'transfer.within_eea': {
    en: 'not applicable (within the EU/EEA)',
    de: 'entfällt (innerhalb der EU/des EWR)',
    note: 'Table cell for a processor with an EU/EEA country code.',
  },
  'processor.first_party': {
    en: 'operated by us',
    de: 'von uns selbst betrieben',
    note: 'Marks a registry processor with `firstParty: true`.',
  },

  // --- Tables ---------------------------------------------------------------------------------------
  'table.processor': { en: 'Service provider', de: 'Dienstleister', note: 'Table header.' },
  'table.legal_entity': { en: 'Company', de: 'Unternehmen', note: 'Table header.' },
  'table.country': { en: 'Country', de: 'Land', note: 'Table header.' },
  'table.transfer': { en: 'Safeguard for third-country transfer', de: 'Garantie für die Drittlandübermittlung', note: 'Table header.' },
  'table.purposes': { en: 'Purposes', de: 'Zwecke', note: 'Table header.' },
  'table.purpose': { en: 'Purpose', de: 'Zweck', note: 'Table header.' },
  'table.dpa': { en: 'Data processing agreement', de: 'Auftragsverarbeitungsvertrag', note: 'Table header.' },
  'table.privacy_info': { en: 'Privacy information', de: 'Datenschutzhinweise', note: 'Table header.' },
  'table.subject_requests': { en: 'Data subject requests', de: 'Betroffenenanfragen', note: 'Table header in the processor list.' },
  'table.kind': { en: 'Type', de: 'Art', note: 'Table header in the cookie table.' },
  'table.name': { en: 'Name or pattern', de: 'Name oder Muster', note: 'Table header in the cookie table.' },
  'table.duration': { en: 'Duration', de: 'Speicherdauer', note: 'Table header in the cookie table.' },
  'table.consent_required': { en: 'Requires consent', de: 'Einwilligung erforderlich', note: 'Table header in the cookie table.' },
  'table.legal_basis': { en: 'Legal basis', de: 'Rechtsgrundlage', note: 'Table header.' },
  'table.data_subjects': { en: 'Categories of data subjects', de: 'Kategorien betroffener Personen', note: 'Table header (Art. 30(1)(c) GDPR).' },
  'table.personal_data': { en: 'Categories of personal data', de: 'Kategorien personenbezogener Daten', note: 'Table header (Art. 30(1)(c) GDPR).' },
  'table.recipients': { en: 'Categories of recipients', de: 'Kategorien von Empfängern', note: 'Table header (Art. 30(1)(d) GDPR).' },
  'table.transfers': { en: 'Transfers to third countries and safeguards', de: 'Übermittlungen in Drittländer und Garantien', note: 'Table header (Art. 30(1)(e) GDPR).' },
  'table.erasure': { en: 'Time limits for erasure', de: 'Löschfristen', note: 'Table header (Art. 30(1)(f) GDPR).' },
  'table.description': { en: 'Description', de: 'Beschreibung', note: 'Table header.' },
  'table.role': { en: 'Role', de: 'Rolle', note: 'Table header in the processor list.' },
  'table.form': { en: 'Form', de: 'Formular', note: 'Table header (collection point).' },
  'table.field': { en: 'Information', de: 'Angabe', note: 'Table header (field of a collection point).' },
  'table.provision': { en: 'Providing it is', de: 'Bereitstellung', note: 'Table header (Art. 13(2)(e) GDPR); cells are provision.* phrases.' },
  'table.consequence': { en: 'If you do not provide it', de: 'Folgen der Nichtbereitstellung', note: 'Table header (Art. 13(2)(e) GDPR); cells are registry texts.' },

  // --- Cookie and storage table ---------------------------------------------------------------------
  'cookies.title': {
    en: 'Cookies and similar technologies: overview',
    de: 'Cookies und ähnliche Technologien: Übersicht',
    note: 'Document title; also the link text in the privacy policy.',
  },
  'cookies.intro': {
    en: 'This overview lists every cookie, storage entry, script, embedded content, pixel and endpoint that this website uses, and every stylesheet, font and media file it loads from another provider.',
    de: 'Diese Übersicht führt alle Cookies, Speichereinträge, Skripte, eingebetteten Inhalte, Zählpixel und Endpunkte auf, die diese Website verwendet, sowie alle Stylesheets, Schriftarten und Mediendateien, die sie von einem anderen Anbieter lädt.',
    note: 'First paragraph of the cookie table.',
  },
  'cookies.empty': {
    en: 'This website does not use any of these technologies.',
    de: 'Diese Website verwendet keine dieser Technologien.',
    note: 'Printed when the registry declares no artefacts.',
  },
  'cookies.pattern': {
    en: 'names matching the pattern {pattern}',
    de: 'Namen nach dem Muster {pattern}',
    note: 'Name cell for an artefact declared by a pattern (a regular expression).',
  },
  'kind.cookie': { en: 'Cookie', de: 'Cookie', note: 'Artefact kind.' },
  'kind.storage.local': { en: 'Local storage', de: 'Lokaler Speicher (Local Storage)', note: 'Artefact kind.' },
  'kind.storage.session': { en: 'Session storage', de: 'Sitzungsspeicher (Session Storage)', note: 'Artefact kind.' },
  'kind.storage.indexeddb': { en: 'IndexedDB database', de: 'IndexedDB-Datenbank', note: 'Artefact kind.' },
  'kind.script': { en: 'Script', de: 'Skript', note: 'Artefact kind.' },
  'kind.iframe': { en: 'Embedded content (iframe)', de: 'Eingebetteter Inhalt (iframe)', note: 'Artefact kind.' },
  'kind.pixel': { en: 'Tracking pixel', de: 'Zählpixel', note: 'Artefact kind.' },
  'kind.endpoint': { en: 'Network endpoint', de: 'Netzwerk-Endpunkt', note: 'Artefact kind.' },
  'kind.stylesheet': { en: 'Stylesheet', de: 'Stylesheet', note: 'Artefact kind: a CSS file loaded from another provider.' },
  'kind.font': { en: 'Font', de: 'Schriftart', note: 'Artefact kind: a font file loaded from another provider.' },
  'kind.media': { en: 'Audio or video file', de: 'Audio- oder Videodatei', note: 'Artefact kind: a media file loaded from another provider.' },
  'duration.session': {
    en: 'Session (until the browser is closed)',
    de: 'Sitzung (bis zum Schließen des Browsers)',
    note: 'Cookie duration `session`.',
  },
  'duration.day_one': { en: '1 day', de: '1 Tag', note: 'A duration of one day.' },
  'duration.days': { en: '{count} days', de: '{count} Tage', note: 'A duration of several days.' },
  'duration.year_one': { en: '1 year', de: '1 Jahr', note: 'A retention of one calendar year ("1y").' },
  'duration.years': { en: '{count} years', de: '{count} Jahre', note: 'A retention of several calendar years ("3y").' },
  'duration.storage_persistent': {
    en: 'Until deleted (no automatic expiry)',
    de: 'Bis zur Löschung (kein automatischer Ablauf)',
    note: 'Duration cell for local storage and IndexedDB entries, which browsers do not expire.',
  },
  'duration.storage_session': {
    en: 'Until the browser tab is closed',
    de: 'Bis zum Schließen des Browser-Tabs',
    note: 'Duration cell for session storage entries.',
  },

  // --- Retention ------------------------------------------------------------------------------------
  'retention.session': {
    en: 'Only for the duration of the session',
    de: 'Nur für die Dauer der Sitzung',
    note: 'Retention `session`.',
  },
  'retention.until_withdrawn': {
    en: 'Until consent is withdrawn',
    de: 'Bis zum Widerruf der Einwilligung',
    note: 'Retention `until-withdrawn`.',
  },
  'retention.after_event': {
    en: '{duration} after {event}',
    de: '{duration} nach {event}',
    note: 'Retention `<n>d-after-<event>`; {event} is the text from `retentionEvents`, e.g. "the report is closed" / "Abschluss der Meldung".',
  },
  'retention.after_event_unlabelled': {
    en: '{duration} after the event “{event}”',
    de: '{duration} nach dem Ereignis „{event}“',
    note: 'Retention `<n>d-after-<event>` when `retentionEvents` does not describe the event; {event} is the registry identifier.',
  },

  // --- Record of processing activities ----------------------------------------------------------------
  'ropa.title': {
    en: 'Record of processing activities (Art. 30 GDPR)',
    de: 'Verzeichnis von Verarbeitungstätigkeiten (Art. 30 DSGVO)',
    note: 'Document title.',
  },
  'ropa.activities.heading': { en: 'Processing activities', de: 'Verarbeitungstätigkeiten', note: 'Section heading.' },
  'ropa.security.heading': {
    en: 'Technical and organisational security measures',
    de: 'Technische und organisatorische Maßnahmen',
    note: 'Section heading (Art. 30(1)(g) GDPR). Body is `securityMeasures` from the registry.',
  },
  'ropa.recipients.none_declared': {
    en: 'none declared',
    de: 'keine angegeben',
    note: 'Recipients cell when no processor is bound to the purpose and the purpose does not state `processors: []`.',
  },

  // --- Processor list ---------------------------------------------------------------------------------
  'processors.title': {
    en: 'Service providers and processors',
    de: 'Dienstleister und Auftragsverarbeiter',
    note: 'Document title.',
  },

  // --- Field notices ----------------------------------------------------------------------------------
  'notice.default': {
    en: 'We use this information for the following purpose: {title}. {description} Legal basis: {basis}. Storage period: {retention}.',
    de: 'Wir verwenden diese Angabe für folgenden Zweck: {title}. {description} Rechtsgrundlage: {basis}. Speicherdauer: {retention}.',
    note: 'Notice shown at a form field whose purpose is based on contract, legal obligation, vital interests or public task. {title} and {description} are the purpose texts from the registry.',
  },
  'notice.legitimate_interest': {
    en: 'We use this information for the following purpose: {title}. {description} Legal basis: {basis}. Storage period: {retention}. You can object to this use (Art. 21 GDPR).',
    de: 'Wir verwenden diese Angabe für folgenden Zweck: {title}. {description} Rechtsgrundlage: {basis}. Speicherdauer: {retention}. Sie können dieser Verwendung widersprechen (Art. 21 DSGVO).',
    note: 'Notice shown at a form field whose purpose is based on legitimate interests.',
  },
  'notice.consent_label': {
    en: 'I consent to this information being used for the following purpose: {title}. {description} Storage period: {retention}. I can withdraw my consent at any time with effect for the future (Art. 7(3) GDPR).',
    de: 'Ich willige ein, dass diese Angabe für folgenden Zweck verwendet wird: {title}. {description} Speicherdauer: {retention}. Meine Einwilligung kann ich jederzeit mit Wirkung für die Zukunft widerrufen (Art. 7 Abs. 3 DSGVO).',
    note: 'Label of the checkbox shown at a form field whose purpose is based on consent. The checkbox is never pre-ticked.',
  },

  // --- Changelog ("What changed") -----------------------------------------------------------------------
  'changelog.title': {
    en: 'What changed in our privacy information',
    de: 'Änderungen unserer Datenschutzinformationen',
    note: 'Title of a changelog entry.',
  },
  'changelog.reconsent': {
    en: 'Because of these changes we will ask you for your consent again.',
    de: 'Aufgrund dieser Änderungen bitten wir Sie erneut um Ihre Einwilligung.',
    note: 'Changelog entry and re-ask prompt, when the diff requires re-consent.',
  },
  'changelog.no_reconsent': {
    en: 'You will not be asked again; the choices you have made remain in effect.',
    de: 'Sie werden nicht erneut gefragt; Ihre bisherige Auswahl gilt weiter.',
    note: 'Changelog entry, when the diff does not require re-consent.',
  },
  'changelog.material.heading': {
    en: 'Changes to what we told you',
    de: 'Änderungen an dem, was wir Ihnen mitgeteilt haben',
    note: 'Heading of the list of material changes.',
  },
  'changelog.other.heading': { en: 'Other changes', de: 'Sonstige Änderungen', note: 'Heading of the list of non-material changes.' },
  'changelog.none': { en: 'There are no changes.', de: 'Es gibt keine Änderungen.', note: 'Printed for an empty diff.' },
  'changelog.previous_version': {
    en: 'Previous version (policy hash): {hash}',
    de: 'Vorherige Version (Policy-Hash): {hash}',
    note: 'Footer of a changelog entry.',
  },
  'change.affects': {
    en: 'Purposes affected: {purposes}.',
    de: 'Betroffene Zwecke: {purposes}.',
    note: 'Appended to a changelog item that names no purpose itself.',
  },
  'change.purpose_added': { en: 'New purpose: {purpose}.', de: 'Neuer Zweck: {purpose}.', note: 'Changelog item.' },
  'change.purpose_removed': {
    en: 'We no longer process data for the purpose “{purpose}”.',
    de: 'Für den Zweck „{purpose}“ verarbeiten wir keine Daten mehr.',
    note: 'Changelog item.',
  },
  'change.basis_changed': {
    en: 'The legal basis for the purpose “{purpose}” changed from “{before}” to “{after}”.',
    de: 'Die Rechtsgrundlage für den Zweck „{purpose}“ wurde von „{before}“ auf „{after}“ geändert.',
    note: 'Changelog item. {before} and {after} are basis.* phrases.',
  },
  'change.purpose_text_changed': {
    en: 'We changed the description of the purpose “{purpose}”.',
    de: 'Wir haben die Beschreibung des Zwecks „{purpose}“ geändert.',
    note: 'Changelog item for a changed purpose title or description.',
  },
  'change.editorial': {
    en: 'Editorial correction without a change in meaning.',
    de: 'Redaktionelle Korrektur ohne inhaltliche Änderung.',
    note: 'Changelog item for formatting-only edits, new or removed translations and respelled durations.',
  },
  'change.data_category_added': {
    en: '“{purpose}”: we now also process the data category {category}.',
    de: '„{purpose}“: Wir verarbeiten nun zusätzlich die Datenkategorie {category}.',
    note: 'Changelog item.',
  },
  'change.data_category_removed': {
    en: '“{purpose}”: we no longer process the data category {category}.',
    de: '„{purpose}“: Die Datenkategorie {category} verarbeiten wir nicht mehr.',
    note: 'Changelog item.',
  },
  'change.retention_changed': {
    en: '“{purpose}”: the storage period changed from “{before}” to “{after}”.',
    de: '„{purpose}“: Die Speicherdauer wurde von „{before}“ auf „{after}“ geändert.',
    note: 'Changelog item for a longer, shorter or otherwise changed retention.',
  },
  'change.default_changed': {
    en: '“{purpose}”: the default setting changed.',
    de: '„{purpose}“: Die Voreinstellung wurde geändert.',
    note: 'Changelog item.',
  },
  'change.controller_changed': {
    en: 'The details of the controller changed.',
    de: 'Die Angaben zum Verantwortlichen wurden geändert.',
    note: 'Changelog item.',
  },
  'change.security_policy_changed': {
    en: 'We changed a technical security setting of this website (its Content Security Policy).',
    de: 'Wir haben eine technische Sicherheitseinstellung dieser Website (ihre Content Security Policy) geändert.',
    note: 'Changelog item for a change to the registry\'s `csp` section. It concerns no purpose.',
  },
  'change.consent_records_changed': {
    en: 'We changed whether and how we keep a record of the choices you make in the privacy settings.',
    de: 'Wir haben geändert, ob und wie wir die Auswahl festhalten, die Sie in den Datenschutz-Einstellungen treffen.',
    note: 'Changelog item for the registry\'s `receipts` section: receipts are now sent to an endpoint, the site opts out of them, or the section is gone.',
  },
  'change.subject_requests_changed': {
    en: 'We changed how you can send us a data protection request through our request form, or how long we keep the record of a request.',
    de: 'Wir haben geändert, wie Sie uns über unser Antragsformular einen Datenschutzantrag senden können oder wie lange wir einen Antrag aufbewahren.',
    note: 'Changelog item for the registry\'s `subjectRequests` section.',
  },
  'change.imprint_changed': {
    en: 'The information in our imprint changed.',
    de: 'Die Angaben in unserem Impressum wurden geändert.',
    note: 'Changelog item for the registry\'s `imprint` section (provider identification under § 5 DDG). It concerns no purpose.',
  },
  'change.contacts_changed': {
    en: 'The details of the data protection officer, the supervisory authority or our representative in the European Union changed.',
    de: 'Die Angaben zum Datenschutzbeauftragten, zur Aufsichtsbehörde oder zu unserem Vertreter in der Europäischen Union wurden geändert.',
    note: 'Changelog item for controller.dpo, controller.supervisoryAuthority and controller.euRepresentative.',
  },
  'change.glossary_changed': {
    en: 'We changed the name of a category of data, of a group of data subjects or of an event that starts a storage period.',
    de: 'Wir haben die Bezeichnung einer Datenkategorie, einer Gruppe betroffener Personen oder eines Ereignisses, mit dem eine Speicherdauer beginnt, geändert.',
    note: 'Changelog item for a reworded entry of dataCategories, dataSubjectCategories or retentionEvents.',
  },
  'change.special_category_changed': {
    en: 'The classification of a category of data as a special category of personal data (Art. 9 GDPR) changed.',
    de: 'Die Einstufung einer Datenkategorie als besondere Kategorie personenbezogener Daten (Art. 9 DSGVO) wurde geändert.',
    note: 'Changelog item for the `special` flag of a data category.',
  },
  'change.adm_changed': {
    en: '“{purpose}”: the information on automated decision-making changed.',
    de: '„{purpose}“: Die Angaben zur automatisierten Entscheidungsfindung wurden geändert.',
    note: 'Changelog item for `automatedDecisionMaking` of a purpose.',
  },
  'change.data_subjects_changed': {
    en: '“{purpose}”: the groups of people whose data we process changed.',
    de: '„{purpose}“: Die Gruppen von Personen, deren Daten wir verarbeiten, wurden geändert.',
    note: 'Changelog item for `dataSubjects` of a purpose.',
  },
  'change.purpose_recipient_added': {
    en: '“{purpose}”: {processor} now also receives data.',
    de: '„{purpose}“: {processor} erhält nun ebenfalls Daten.',
    note: 'Changelog item for a processor added to `processors` of a purpose.',
  },
  'change.purpose_recipient_removed': {
    en: '“{purpose}”: {processor} no longer receives data.',
    de: '„{purpose}“: {processor} erhält keine Daten mehr.',
    note: 'Changelog item for a processor removed from `processors` of a purpose.',
  },
  'change.processor_added': { en: 'New service provider: {processor}.', de: 'Neuer Dienstleister: {processor}.', note: 'Changelog item.' },
  'change.processor_removed': {
    en: 'We no longer use the service provider {processor}.',
    de: 'Den Dienstleister {processor} setzen wir nicht mehr ein.',
    note: 'Changelog item.',
  },
  'change.processor_changed': {
    en: 'The details of the service provider {processor} changed.',
    de: 'Die Angaben zum Dienstleister {processor} wurden geändert.',
    note: 'Changelog item for a changed name, company, role, links or first-party flag.',
  },
  'change.processor_transfer_changed': {
    en: 'The country, or the safeguard for third-country transfer, of the service provider {processor} changed.',
    de: 'Das Land oder die Garantie für die Drittlandübermittlung des Dienstleisters {processor} wurde geändert.',
    note: 'Changelog item.',
  },
  'change.artefact_added': {
    en: 'New cookie or similar technology: {artefact}.',
    de: 'Neues Cookie oder neue ähnliche Technologie: {artefact}.',
    note: 'Changelog item.',
  },
  'change.artefact_removed': {
    en: 'We no longer use the cookie or similar technology {artefact}.',
    de: 'Das Cookie bzw. die ähnliche Technologie {artefact} verwenden wir nicht mehr.',
    note: 'Changelog item.',
  },
  'change.artefact_changed': {
    en: 'The cookie or similar technology {artefact} changed.',
    de: 'Das Cookie bzw. die ähnliche Technologie {artefact} wurde geändert.',
    note: 'Changelog item for any other change to a declared artefact.',
  },
  'change.collection_added': {
    en: 'We now collect additional information in a form.',
    de: 'In einem Formular erheben wir nun zusätzliche Angaben.',
    note: 'Changelog item for a new collection point or field.',
  },
  'change.collection_removed': {
    en: 'We no longer collect certain information in a form.',
    de: 'Bestimmte Angaben in einem Formular erheben wir nicht mehr.',
    note: 'Changelog item for a removed collection point or field.',
  },
  'change.collection_changed': {
    en: 'The way we collect or use information from a form changed.',
    de: 'Die Erhebung oder Verwendung von Angaben aus einem Formular wurde geändert.',
    note: 'Changelog item for any other change to a collection point or field.',
  },
  'change.locales_changed': {
    en: 'The languages in which this information is available changed.',
    de: 'Die Sprachen, in denen diese Informationen verfügbar sind, wurden geändert.',
    note: 'Changelog item.',
  },
  'change.other': {
    en: 'Another change to our privacy information.',
    de: 'Eine weitere Änderung unserer Datenschutzinformationen.',
    note: 'Changelog item for a change the generator has no specific sentence for.',
  },
  // --- Data subject requests (only with `subjectRequests`) ------------------------------------------
  // The built-in purpose, as the documents list it.
  'subject_request.purpose.title': {
    en: 'Handling your data protection requests',
    de: 'Bearbeitung Ihrer Datenschutzanfragen',
    note: 'Title of the built-in purpose `subject-requests`, wherever purposes are listed.',
  },
  'subject_request.purpose.description': {
    en: 'When you ask us through our request form for a copy of your personal data or for its erasure, we record the request, forward it to the person who answers it, and keep the record to be able to show that and when we answered.',
    de: 'Wenn Sie über unser Antragsformular eine Kopie Ihrer personenbezogenen Daten oder deren Löschung verlangen, erfassen wir den Antrag, leiten ihn an die Person weiter, die ihn beantwortet, und bewahren den Vorgang auf, um nachweisen zu können, dass und wann wir geantwortet haben.',
    note: 'Description of the built-in purpose `subject-requests`.',
  },
  'subject_request.category.requester_email': {
    en: 'Email address of the person making the request',
    de: 'E-Mail-Adresse der antragstellenden Person',
    note: 'Data category `requester_email` of the built-in purpose.',
  },
  'subject_request.category.request_details': {
    en: 'The request (its type, the details given, its dates and outcome)',
    de: 'Der Antrag (seine Art, die Angaben dazu, seine Daten und sein Ergebnis)',
    note: 'Data category `request_details` of the built-in purpose.',
  },
  'subject_request.subjects.requesters': {
    en: 'People who send a data protection request',
    de: 'Personen, die einen Datenschutzantrag stellen',
    note: 'Data subject category `requesters` of the built-in purpose (record of processing activities).',
  },
  'subject_request.event.closed': {
    en: 'the request is closed',
    de: 'Abschluss des Antrags',
    note: 'Retention event of the built-in purpose, after "3 years after …" / "3 Jahre nach …".',
  },
  'subject_request.type_phrase.access': {
    en: 'access to your data',
    de: 'Auskunft über Ihre Daten',
    note: 'Item of {types} in `policy.rights.form`.',
  },
  'subject_request.type_phrase.erasure': {
    en: 'erasure of your data',
    de: 'Löschung Ihrer Daten',
    note: 'Item of {types} in `policy.rights.form`.',
  },
  'subject_request.type.access': {
    en: 'Access (Art. 15 GDPR)',
    de: 'Auskunft (Art. 15 DSGVO)',
    note: 'The request type `access` in emails to the controller and to the requester.',
  },
  'subject_request.type.erasure': {
    en: 'Erasure (Art. 17 GDPR)',
    de: 'Löschung (Art. 17 DSGVO)',
    note: 'The request type `erasure` in emails to the controller and to the requester.',
  },

  // The generated form and the pages the handler answers with. Addressed to visitors.
  'subject_request.form.title': {
    en: 'Data protection request',
    de: 'Datenschutzantrag',
    note: 'Heading of the generated request form and page title.',
  },
  'subject_request.form.intro': {
    en: 'Ask us for a copy of the personal data we hold about you, or for its erasure. We answer by email, as a rule within one month.',
    de: 'Verlangen Sie eine Kopie der personenbezogenen Daten, die wir über Sie gespeichert haben, oder deren Löschung. Wir antworten per E-Mail, in der Regel innerhalb eines Monats.',
    note: 'First paragraph of the request form. Mentions only the types the form offers in general terms.',
  },
  'subject_request.form.email': { en: 'Your email address', de: 'Ihre E-Mail-Adresse', note: 'Label of the email field.' },
  'subject_request.form.email_hint': {
    en: 'We send our answer to this address.',
    de: 'An diese Adresse senden wir unsere Antwort.',
    note: 'Hint under the email field.',
  },
  'subject_request.form.type': { en: 'What would you like us to do?', de: 'Was sollen wir tun?', note: 'Legend of the request type choice.' },
  'subject_request.form.type.access': {
    en: 'Send me a copy of my data (access)',
    de: 'Mir eine Kopie meiner Daten senden (Auskunft)',
    note: 'Radio option for the request type `access`.',
  },
  'subject_request.form.type.erasure': {
    en: 'Erase my data (erasure)',
    de: 'Meine Daten löschen (Löschung)',
    note: 'Radio option for the request type `erasure`.',
  },
  'subject_request.form.details': { en: 'Details (optional)', de: 'Angaben (optional)', note: 'Label of the details field.' },
  'subject_request.form.details_hint': {
    en: 'Anything that helps us find your data, for example an account name or an order number. At most {max} characters.',
    de: 'Alles, was uns hilft, Ihre Daten zu finden, zum Beispiel ein Kontoname oder eine Bestellnummer. Höchstens {max} Zeichen.',
    note: 'Hint under the details field.',
  },
  'subject_request.form.honeypot': {
    en: 'Leave this field empty',
    de: 'Dieses Feld bitte leer lassen',
    note: 'Label of the hidden field that catches automated submissions. Visible only without the site\'s stylesheet.',
  },
  'subject_request.form.notice': {
    en: 'We use your email address and your request only to answer it, and keep a record of it for {retention} after we have closed it. Your browser also sends the cookie that holds your privacy choices, so that we can find the record of those choices.',
    de: 'Wir verwenden Ihre E-Mail-Adresse und Ihren Antrag nur, um ihn zu beantworten, und bewahren ihn nach seinem Abschluss {retention} lang auf. Ihr Browser sendet außerdem das Cookie mit Ihren Datenschutz-Einstellungen mit, damit wir die Aufzeichnung dieser Einstellungen finden können.',
    note: 'Notice at the request form (Art. 13 GDPR in short).',
  },
  'subject_request.form.notice_confirmation': {
    en: 'We will email you a link to confirm that the request is yours.',
    de: 'Wir senden Ihnen per E-Mail einen Link, mit dem Sie bestätigen, dass der Antrag von Ihnen stammt.',
    note: 'Added to the notice when the registry has `subjectRequests.requesterEmail`.',
  },
  'subject_request.form.submit': { en: 'Send request', de: 'Antrag senden', note: 'Submit button of the request form.' },
  'subject_request.page.received.title': { en: 'Request received', de: 'Antrag eingegangen', note: 'Page after a request was sent.' },
  'subject_request.page.received.body': {
    en: 'Thank you. We have received your request and will answer it by email, as a rule within one month.',
    de: 'Vielen Dank. Wir haben Ihren Antrag erhalten und beantworten ihn per E-Mail, in der Regel innerhalb eines Monats.',
    note: 'Page after a request was sent. Shown whatever the request contained.',
  },
  'subject_request.page.received.confirm': {
    en: 'If the address you gave is valid, you will shortly receive an email with a link to confirm the request.',
    de: 'Wenn die angegebene Adresse gültig ist, erhalten Sie in Kürze eine E-Mail mit einem Link zur Bestätigung des Antrags.',
    note: 'Added to the received page when the registry has `subjectRequests.requesterEmail`.',
  },
  'subject_request.page.confirm.title': { en: 'Confirm your request', de: 'Antrag bestätigen', note: 'Page the confirmation link opens.' },
  'subject_request.page.confirm.body': {
    en: 'Press the button to confirm that you sent this data protection request. Opening the link alone confirms nothing.',
    de: 'Drücken Sie die Schaltfläche, um zu bestätigen, dass Sie diesen Datenschutzantrag gestellt haben. Das Öffnen des Links allein bestätigt nichts.',
    note: 'Page the confirmation link opens, above the button.',
  },
  'subject_request.page.confirm.button': { en: 'Confirm my request', de: 'Meinen Antrag bestätigen', note: 'The button that confirms the request.' },
  'subject_request.page.confirmed.title': { en: 'Request confirmed', de: 'Antrag bestätigt', note: 'Page after the confirmation link was opened.' },
  'subject_request.page.confirmed.body': {
    en: 'Thank you for confirming your request. We will answer it by email.',
    de: 'Vielen Dank für die Bestätigung Ihres Antrags. Wir beantworten ihn per E-Mail.',
    note: 'Page after the confirmation link was opened.',
  },
  'subject_request.page.link_invalid.title': {
    en: 'This link is no longer valid',
    de: 'Dieser Link ist nicht mehr gültig',
    note: 'Page for a confirmation link that expired, was already used or was altered.',
  },
  'subject_request.page.link_invalid.body': {
    en: 'The confirmation link has expired, has already been used, or is incomplete. If you still want to make the request, please send it again.',
    de: 'Der Bestätigungslink ist abgelaufen, wurde bereits verwendet oder ist unvollständig. Wenn Sie den Antrag weiterhin stellen möchten, senden Sie ihn bitte erneut.',
    note: 'Page for a confirmation link that expired, was already used or was altered.',
  },
  'subject_request.page.back': { en: 'Back to the request form', de: 'Zurück zum Antragsformular', note: 'Link from the result pages to the form.' },

  // Emails. Placeholders in braces are filled by @consent-kit/server when the email is sent.
  'subject_request.email.notification.subject': {
    en: 'Data protection request {id}: {type}',
    de: 'Datenschutzantrag {id}: {type}',
    note: 'Subject of the email to the controller\'s mailbox (`subjectRequests.notify`). Addressed to the controller.',
  },
  'subject_request.email.notification.body': {
    en: 'A data protection request was received through the request form. Reply to this email to answer the requester.\n\nType: {type}\nFrom: {email}\nRequest id: {id}\nReceived: {received}\nAnswer due by: {due} (one month, Art. 12(3) GDPR)\nConsent cookie: {cookie}\nConfirmed by the requester: {confirmed}\n\nDetails given:\n{details}\n\n{checklist}',
    de: 'Über das Antragsformular ist ein Datenschutzantrag eingegangen. Antworten Sie auf diese E-Mail, um der antragstellenden Person zu antworten.\n\nArt: {type}\nVon: {email}\nAntrags-Id: {id}\nEingegangen: {received}\nAntwort fällig bis: {due} (ein Monat, Art. 12 Abs. 3 DSGVO)\nConsent-Cookie: {cookie}\nVon der antragstellenden Person bestätigt: {confirmed}\n\nAngaben:\n{details}\n\n{checklist}',
    note: 'Body of the email to the controller. {checklist} is the fulfilment checklist of the request type. Addressed to the controller.',
  },
  'subject_request.email.cookie_present': {
    en: 'sent; it matches {count} stored consent receipt(s)',
    de: 'mitgesendet; es passt zu {count} gespeicherten Einwilligungsnachweis(en)',
    note: '{cookie} in the notification when the browser sent the consent cookie.',
  },
  'subject_request.email.cookie_absent': {
    en: 'not sent (no consent receipts can be tied to this request)',
    de: 'nicht mitgesendet (dem Antrag lassen sich keine Einwilligungsnachweise zuordnen)',
    note: '{cookie} in the notification when the browser sent no consent cookie.',
  },
  'subject_request.email.confirmed_pending': {
    en: 'not yet (a confirmation link was emailed)',
    de: 'noch nicht (ein Bestätigungslink wurde per E-Mail versandt)',
    note: '{confirmed} in the notification when requester confirmation is enabled.',
  },
  'subject_request.email.confirmed_not_asked': {
    en: 'not asked (no confirmation email is configured); check the identity of the requester yourself',
    de: 'nicht angefragt (keine Bestätigungs-E-Mail eingerichtet); prüfen Sie die Identität der antragstellenden Person selbst',
    note: '{confirmed} in the notification without `requesterEmail`.',
  },
  'subject_request.email.no_details': { en: '(none)', de: '(keine)', note: '{details} in the notification when the field was left empty.' },
  'subject_request.email.confirmation.subject': {
    en: 'Please confirm your data protection request',
    de: 'Bitte bestätigen Sie Ihren Datenschutzantrag',
    note: 'Subject of the confirmation email to the requester.',
  },
  'subject_request.email.confirmation.body': {
    en: 'We received a data protection request ({type}) that gave this email address.\n\nTo confirm that you sent it, open this link within {days} days and press the button on the page:\n{link}\n\nIf you did not send this request, ignore this email.\n\n{controller}',
    de: 'Wir haben einen Datenschutzantrag ({type}) erhalten, in dem diese E-Mail-Adresse angegeben wurde.\n\nUm zu bestätigen, dass der Antrag von Ihnen stammt, öffnen Sie innerhalb von {days} Tagen diesen Link und drücken Sie die Schaltfläche auf der Seite:\n{link}\n\nWenn Sie diesen Antrag nicht gestellt haben, ignorieren Sie diese E-Mail.\n\n{controller}',
    note: 'Body of the confirmation email to the requester. {controller} is the controller\'s name. Addressed to the requester.',
  },
  'subject_request.email.reminder.subject': {
    en: 'Data protection requests due: {count}',
    de: 'Fällige Datenschutzanträge: {count}',
    note: 'Subject of the reminder email to the controller.',
  },
  'subject_request.email.reminder.body': {
    en: 'These data protection requests are still open and due within {days} days or overdue:\n\n{items}\n\nClose each request with its outcome once it is answered.',
    de: 'Diese Datenschutzanträge sind noch offen und innerhalb von {days} Tagen fällig oder überfällig:\n\n{items}\n\nSchließen Sie jeden Antrag mit seinem Ergebnis ab, sobald er beantwortet ist.',
    note: 'Body of the reminder email to the controller.',
  },
  'subject_request.email.reminder.item': {
    en: '- {id} ({type}) from {email}, received {received}, due {due}',
    de: '- {id} ({type}) von {email}, eingegangen {received}, fällig {due}',
    note: 'One line of the reminder.',
  },
  'subject_request.email.reminder.overdue': { en: ' (OVERDUE)', de: ' (ÜBERFÄLLIG)', note: 'Appended to a reminder line whose due date has passed.' },
  'subject_request.email.reminder.not_notified': {
    en: ' (the notification of this request could not be sent: it is not in your inbox)',
    de: ' (die Benachrichtigung zu diesem Antrag konnte nicht versandt werden: sie ist nicht in Ihrem Posteingang)',
    note: 'Appended to a reminder line whose notification email failed.',
  },

  // The fulfilment checklist: addressed to the person who answers the request.
  'checklist.title.access': {
    en: 'Checklist for an access request (Art. 15 GDPR)',
    de: 'Checkliste für einen Auskunftsantrag (Art. 15 DSGVO)',
    note: 'Heading of the fulfilment checklist for `access`.',
  },
  'checklist.title.erasure': {
    en: 'Checklist for an erasure request (Art. 17 GDPR)',
    de: 'Checkliste für einen Löschantrag (Art. 17 DSGVO)',
    note: 'Heading of the fulfilment checklist for `erasure`.',
  },
  'checklist.disclaimer': {
    en: 'Generated from the privacy registry. It lists what the registry declares; data the registry does not know about is not on it. Not legal advice.',
    de: 'Aus dem Datenschutz-Register erzeugt. Sie nennt, was das Register angibt; Daten, die das Register nicht kennt, fehlen. Keine Rechtsberatung.',
    note: 'First line of every checklist.',
  },
  'checklist.identity': {
    en: 'Make sure the request comes from the person the data is about: answer only to the address the request came from, and ask for more only if you have reasonable doubts (Art. 12(6) GDPR).',
    de: 'Stellen Sie sicher, dass der Antrag von der betroffenen Person stammt: Antworten Sie nur an die Adresse, von der der Antrag kam, und verlangen Sie weitere Angaben nur bei begründeten Zweifeln (Art. 12 Abs. 6 DSGVO).',
    note: 'Checklist step.',
  },
  'checklist.purposes.access': {
    en: 'Gather the data of each purpose, with the information Art. 15(1) GDPR asks for (purpose, categories, recipients, retention):',
    de: 'Stellen Sie die Daten jedes Zwecks zusammen, mit den Angaben nach Art. 15 Abs. 1 DSGVO (Zweck, Kategorien, Empfänger, Speicherdauer):',
    note: 'Checklist step before the list of purposes, for `access`.',
  },
  'checklist.purposes.erasure': {
    en: 'Delete the data of each purpose that is not exempt (see below):',
    de: 'Löschen Sie die Daten jedes Zwecks, der nicht ausgenommen ist (siehe unten):',
    note: 'Checklist step before the list of purposes, for `erasure`.',
  },
  'checklist.purpose': {
    en: '- {purpose} ({basis}): {categories}. Kept: {retention}.',
    de: '- {purpose} ({basis}): {categories}. Speicherdauer: {retention}.',
    note: 'One purpose in the checklist.',
  },
  'checklist.where': { en: '  Where: {places}', de: '  Wo: {places}', note: 'Under a purpose: its artefacts and collection points.' },
  'checklist.where_none': {
    en: '  Where: nothing in the registry says (no artefact or form is bound to it); look in the systems that serve it.',
    de: '  Wo: Das Register sagt es nicht (kein Artefakt oder Formular gehört dazu); sehen Sie in den Systemen nach, die ihm dienen.',
    note: 'Under a purpose without artefacts or collection points.',
  },
  'checklist.artefact': { en: '{kind} {name}', de: '{kind} {name}', note: 'One artefact in "Where:", e.g. "Cookie `_ga`".' },
  'checklist.form': { en: 'form {name}', de: 'Formular {name}', note: 'One collection point in "Where:".' },
  'checklist.request_records': {
    en: 'the request records of the request handler',
    de: 'die Antragsaufzeichnungen des Antrags-Handlers',
    note: '"Where:" of the built-in purpose.',
  },
  'checklist.recipients': { en: '  Recipients: {processors}', de: '  Empfänger: {processors}', note: 'Under a purpose: its processors.' },
  'checklist.processors': {
    en: 'Ask each processor for the data it holds, where it does not act on your instructions automatically:',
    de: 'Fragen Sie jeden Auftragsverarbeiter nach den Daten, die er hält, soweit er nicht ohnehin auf Ihre Weisung handelt:',
    note: 'Checklist step before the list of processors.',
  },
  'checklist.processor': { en: '- {processor}: {process}', de: '- {processor}: {process}', note: 'One processor in the checklist.' },
  'checklist.processor_none': {
    en: 'no process for data subject requests is recorded (add "subjectRequestProcess" to the processor in the registry)',
    de: 'kein Verfahren für Betroffenenanträge hinterlegt (ergänzen Sie "subjectRequestProcess" beim Auftragsverarbeiter im Register)',
    note: 'Instead of a link, when the processor has no `subjectRequestProcess`.',
  },
  'checklist.no_processors': {
    en: '- The registry declares no third-party processor.',
    de: '- Das Register nennt keinen externen Auftragsverarbeiter.',
    note: 'Instead of the list of processors.',
  },
  'checklist.keep': {
    en: 'Do not erase data you are legally obliged to keep (Art. 17(3)(b) GDPR); tell the requester what you keep and why:',
    de: 'Löschen Sie keine Daten, die Sie aufgrund einer rechtlichen Verpflichtung aufbewahren müssen (Art. 17 Abs. 3 lit. b DSGVO); teilen Sie der antragstellenden Person mit, was Sie aufbewahren und warum:',
    note: 'Erasure checklist step before the purposes under legal_obligation.',
  },
  'checklist.keep_item': { en: '- {purpose}', de: '- {purpose}', note: 'One purpose under legal_obligation.' },
  'checklist.receipts.access': {
    en: 'Consent receipts: if the browser sent its consent cookie, findReceipts(store, consentId) lists the stored proofs of its consent decisions (the notification says how many match). Include them in the answer.',
    de: 'Einwilligungsnachweise: Hat der Browser sein Consent-Cookie mitgesendet, listet findReceipts(store, consentId) die gespeicherten Nachweise seiner Einwilligungsentscheidungen (die Benachrichtigung nennt ihre Anzahl). Nehmen Sie sie in die Antwort auf.',
    note: 'Checklist step for `access` when the registry sends consent receipts.',
  },
  'checklist.receipts.erasure': {
    en: 'Consent receipts: they are the proof of consent (Art. 7(1) GDPR). Decide whether you still need them; if not, eraseReceipts(store, consentId) deletes those of this browser.',
    de: 'Einwilligungsnachweise: Sie belegen die Einwilligung (Art. 7 Abs. 1 DSGVO). Entscheiden Sie, ob Sie sie noch benötigen; wenn nicht, löscht eraseReceipts(store, consentId) die Nachweise dieses Browsers.',
    note: 'Checklist step for `erasure` when the registry sends consent receipts.',
  },
  'checklist.answer': {
    en: 'Answer the requester by the due date. If the request is complex or one of many, you may extend it by two further months, telling the requester why within the first month (Art. 12(3) GDPR). Then close the request with its outcome.',
    de: 'Antworten Sie der antragstellenden Person bis zum Fälligkeitsdatum. Ist der Antrag komplex oder einer von vielen, können Sie die Frist um zwei weitere Monate verlängern und teilen dies innerhalb des ersten Monats mit Gründen mit (Art. 12 Abs. 3 DSGVO). Schließen Sie den Antrag danach mit seinem Ergebnis ab.',
    note: 'Last checklist step.',
  },

  // --- Imprint (only with `imprint`) ------------------------------------------------------------------
  // The provider identification under § 5 DDG and § 18 (2) MStV. The German text is the one that
  // counts; the English one is a translation for visitors.
  'imprint.title': { en: 'Imprint', de: 'Impressum', note: 'Document title of the imprint.' },
  'imprint.provider.heading': {
    en: 'Information pursuant to § 5 DDG',
    de: 'Angaben gemäß § 5 DDG',
    note: 'Imprint, first section heading, followed by the controller\'s name and address, its legal form and its representatives.',
  },
  'imprint.legal_form': {
    en: 'Legal form: {legalForm}',
    de: 'Rechtsform: {legalForm}',
    note: 'Imprint, under the provider\'s name; only with `imprint.legalForm`.',
  },
  'imprint.represented_by': {
    en: 'Represented by: {names}',
    de: 'Vertreten durch: {names}',
    note: 'Imprint, the persons authorised to represent a legal entity; only with `imprint.representedBy`.',
  },
  'imprint.contact.heading': { en: 'Contact', de: 'Kontakt', note: 'Imprint, section heading (§ 5(1) no. 2 DDG).' },
  'imprint.contact.email': { en: 'Email: {email}', de: 'E-Mail: {email}', note: 'Imprint, contact section: `controller.contact`.' },
  'imprint.contact.phone': { en: 'Phone: {phone}', de: 'Telefon: {phone}', note: 'Imprint, contact section; only with `imprint.phone`.' },
  'imprint.contact.form': {
    en: 'Contact form: {link}',
    de: 'Kontaktformular: {link}',
    note: 'Imprint, contact section; only with `imprint.contactForm`.',
  },
  'imprint.register.heading': { en: 'Register entry', de: 'Registereintrag', note: 'Imprint, section heading (§ 5(1) no. 4 DDG); only with `imprint.register`.' },
  'imprint.register.commercial': {
    en: 'Entered in the commercial register (Handelsregister).',
    de: 'Eintragung im Handelsregister.',
    note: 'Imprint, register section, for `register.type: commercial`.',
  },
  'imprint.register.association': {
    en: 'Entered in the register of associations (Vereinsregister).',
    de: 'Eintragung im Vereinsregister.',
    note: 'Imprint, register section, for `register.type: association`.',
  },
  'imprint.register.partnership': {
    en: 'Entered in the register of partnerships (Partnerschaftsregister).',
    de: 'Eintragung im Partnerschaftsregister.',
    note: 'Imprint, register section, for `register.type: partnership`.',
  },
  'imprint.register.cooperative': {
    en: 'Entered in the register of cooperatives (Genossenschaftsregister).',
    de: 'Eintragung im Genossenschaftsregister.',
    note: 'Imprint, register section, for `register.type: cooperative`.',
  },
  'imprint.register.court': { en: 'Register court: {court}', de: 'Registergericht: {court}', note: 'Imprint, register section.' },
  'imprint.register.number': { en: 'Registration number: {number}', de: 'Registernummer: {number}', note: 'Imprint, register section.' },
  'imprint.vat.heading': { en: 'VAT ID', de: 'Umsatzsteuer-ID', note: 'Imprint, section heading (§ 5(1) no. 6 DDG); only with `imprint.vatId`.' },
  'imprint.vat.body': {
    en: 'VAT identification number pursuant to § 27a of the German VAT Act (Umsatzsteuergesetz): {vatId}',
    de: 'Umsatzsteuer-Identifikationsnummer gemäß § 27a Umsatzsteuergesetz: {vatId}',
    note: 'Imprint, VAT section.',
  },
  'imprint.business_id.heading': {
    en: 'Business ID',
    de: 'Wirtschafts-ID',
    note: 'Imprint, section heading (§ 5(1) no. 6 DDG); only with `imprint.businessId`.',
  },
  'imprint.business_id.body': {
    en: 'Business identification number pursuant to § 139c of the German Fiscal Code (Abgabenordnung): {businessId}',
    de: 'Wirtschafts-Identifikationsnummer gemäß § 139c Abgabenordnung: {businessId}',
    note: 'Imprint, business ID section.',
  },
  'imprint.editorial.heading': {
    en: 'Responsible for the content pursuant to § 18(2) MStV',
    de: 'Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV',
    note: 'Imprint, section heading for journalistic-editorial content (Medienstaatsvertrag); only with `imprint.editorialResponsible`, whose name and address follow.',
  },
} as const satisfies Record<string, PhraseDefinition>;
