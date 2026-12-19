import { describe, expect, it } from 'vitest';
import type { ExportedEntity } from '../variants/flattenExport';
import type { GdsnItemDb } from './db/deliveriesDatabase';
import { buildGdsnItems, type GdsnItem } from './gdsnItem';
import { hashOfItem, planGdsnDiscontinue, planGdsnSend } from './gdsnPlan';
import { parseGdsnResponse } from './gdsnResponse';
import { statusOfResponses } from './gdsnResponses';
import { validateGdsnItems } from './gdsnValidation';
import { toNotificationXml, toPublicationXml } from './gdsnXml';

const EACH = '7300000000011';
const CASE = '17300000000018';

const values = (gtin: string, descriptor = 'BASE_UNIT_OR_EACH') => ({
  gtin,
  brand_name: 'Acme',
  functional_name: 'Drill',
  description_short: 'A drill',
  trade_item_unit_descriptor: descriptor,
  gpc_brick: '10000159',
  net_content: { amount: 1.5, unit: 'kg' }
});

const entity = (entity_id: string, over: Record<string, unknown>): ExportedEntity => ({
  entity_id,
  level: 0,
  values: over
});

const exported = [entity('case', values(CASE, 'CASE')), entity('each', values(EACH))];
const links = [{ source_entity_id: 'case', target_entity_id: 'each', quantity: 12 }];
const items = () => buildGdsnItems([{ locale: '', entities: exported }], null, links);

const row = (item: GdsnItem, over: Partial<GdsnItemDb> = {}): GdsnItemDb => ({
  target_id: 't',
  entity_id: item.entity_id,
  workspace_id: 'default',
  gtin: item.gtin,
  data: item,
  content_hash: hashOfItem(item),
  message_id: 'm',
  transaction_id: 'x',
  command: 'ADD',
  status: 'accepted',
  accepted: true,
  rejection_ids: [],
  sent_at: new Date(),
  ...over
});

describe('GDSN items', () => {
  it('pads GTINs, links packages to what they hold and takes texts of every locale', () => {
    const [box, each] = buildGdsnItems(
      [
        { locale: 'en', entities: exported },
        {
          locale: 'sv-SE',
          entities: [entity('each', { ...values(EACH), functional_name: 'Borr' })]
        }
      ],
      null,
      links
    );
    expect(box!.children).toEqual([{ entity_id: 'each', gtin: `0${EACH}`, quantity: 12 }]);
    expect(each!.texts['functional_name']).toEqual([
      { language: 'en', text: 'Drill' },
      { language: 'sv', text: 'Borr' }
    ]);
  });

  it('accepts sound items', () => {
    expect(validateGdsnItems(items()).rejections).toEqual([]);
  });

  it('refuses a package with what it holds', () => {
    const bad = buildGdsnItems(
      [{ locale: '', entities: [exported[0]!, entity('each', values('123'))] }],
      null,
      links
    );
    const { accepted, rejections } = validateGdsnItems(bad);
    expect(accepted).toEqual([]);
    expect(rejections).toEqual([
      { entity_id: 'each', field: 'gtin', reason: { code: 'format' } },
      { entity_id: 'case', field: 'children', reason: { code: 'child' } }
    ]);
  });

  it('refuses a missing child, a bad count and packages that hold each other', () => {
    const refused = (bad: typeof links) =>
      validateGdsnItems(
        buildGdsnItems([{ locale: '', entities: exported }], null, bad)
      ).rejections.map(item => item.entity_id);
    expect(refused([{ ...links[0]!, target_entity_id: 'gone' }])).toEqual(['case']);
    expect(refused([{ ...links[0]!, quantity: 0 }])).toEqual(['case']);
    expect(
      refused([...links, { source_entity_id: 'each', target_entity_id: 'case', quantity: 1 }])
    ).toEqual(['case', 'each']);
  });
});

describe('GDSN plan', () => {
  it('adds a new hierarchy as one transaction', () => {
    const plan = planGdsnSend(items(), []);
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ command: 'ADD', root: { item: { entity_id: 'case' } } });
    expect(plan[0]!.items.map(item => item.entity_id)).toEqual(['case', 'each']);
  });

  it('sends nothing that is unchanged, and refreshes what holds a change', () => {
    const [box, each] = items();
    expect(planGdsnSend(items(), [row(box!), row(each!)])).toEqual([]);
    expect(planGdsnSend(items(), [row(box!), row(each!, { content_hash: 'old' })])).toMatchObject([
      { command: 'CHANGE_BY_REFRESH' }
    ]);
    expect(
      planGdsnSend(items(), [row(box!, { status: 'rejected', accepted: false }), row(each!)])
    ).toMatchObject([{ command: 'ADD' }]);
  });

  it('discontinues an archived item once', () => {
    const [box, each] = items();
    expect(planGdsnDiscontinue([row(box!), row(each!)], new Set(['case']))).toHaveLength(1);
    expect(planGdsnDiscontinue([row(box!, { content_hash: '' })], new Set(['case']))).toEqual([]);
  });
});

describe('GDSN messages', () => {
  const settings = {
    information_provider_gln: '7300000000011',
    information_provider_name: 'Acme & Co',
    data_pool_gln: '7300000000028',
    target_market: '752',
    recipient_glns: ['7300000000035'],
    additional_locales: [],
    hierarchy: null,
    response_path: null
  };
  const context = { settings, messageId: 'm1', created: new Date('2026-01-02T03:04:05Z') };

  it('nests what a package holds in the notification', () => {
    const xml = toNotificationXml(planGdsnSend(items(), []), context);
    expect(xml).toContain('<documentCommandHeader type="ADD">');
    expect(xml).toContain('<partyName>Acme &amp; Co</partyName>');
    expect(xml).toContain('<netContent measurementUnitCode="KGM">1.5</netContent>');
    expect(xml).toContain(
      `<childTradeItem><gtin>0${EACH}</gtin><quantityOfNextLowerLevelTradeItem>12</quantityOfNextLowerLevelTradeItem></childTradeItem>`
    );
    expect(xml).toContain('<catalogueItemChildItemLink><quantity>12</quantity><catalogueItem>');
    expect(xml).not.toContain('discontinuedDateTime');
  });

  it('publishes the top of each hierarchy to each recipient', () => {
    const xml = toPublicationXml(planGdsnSend(items(), []), context);
    expect(xml.match(/<publishToGLN>/g)).toHaveLength(1);
    expect(xml).toContain(`<gtin>${CASE}</gtin>`);
  });
});

describe('GDSN responses', () => {
  it('reads the answers of a GS1 response', () => {
    const answers = parseGdsnResponse(`
      <r:gS1ResponseMessage xmlns:r="urn:gs1:gdsn:gs1_response:xsd:3"><gS1Response>
        <originatingMessageIdentifier><entityIdentification>m1</entityIdentification></originatingMessageIdentifier>
        <transactionResponse>
          <transactionIdentifier><entityIdentification>ok</entityIdentification></transactionIdentifier>
          <responseStatusCode>ACCEPTED</responseStatusCode>
        </transactionResponse>
        <gS1Exception><transactionException>
          <entityIdentification><entityIdentification>bad</entityIdentification></entityIdentification>
          <commandException><documentException><attributeException>
            <attributeName>brandName</attributeName>
            <gS1Error><errorCode>E1</errorCode><errorDescription>Unknown brand</errorDescription></gS1Error>
          </attributeException></documentException></commandException>
        </transactionException></gS1Exception>
      </gS1Response></r:gS1ResponseMessage>`);
    expect(answers).toEqual([
      { match: { transactionId: 'ok' }, recipient: '', status: 'accepted', messages: [] },
      {
        match: { transactionId: 'bad' },
        recipient: '',
        status: 'rejected',
        messages: [{ code: 'E1', text: 'brandName: Unknown brand' }]
      }
    ]);
  });

  it('rejects the whole message for a message exception', () => {
    expect(
      parseGdsnResponse(`<gS1Response>
        <originatingMessageIdentifier><entityIdentification>m1</entityIdentification></originatingMessageIdentifier>
        <gS1Exception><messageException><gS1Error><errorCode>S1</errorCode></gS1Error></messageException></gS1Exception>
      </gS1Response>`)
    ).toEqual([
      {
        match: { messageId: 'm1' },
        recipient: '',
        status: 'rejected',
        messages: [{ code: 'S1', text: 'S1' }]
      }
    ]);
  });

  it('reads a confirmation of a recipient, with messages for the items below', () => {
    const answers = parseGdsnResponse(`<catalogueItemConfirmation>
      <catalogueItemConfirmationState>
        <catalogueItemConfirmationStateCode>REJECTED</catalogueItemConfirmationStateCode>
        <recipientGLN>7300000000032</recipientGLN>
      </catalogueItemConfirmationState>
      <catalogueItemReference><gtin>${CASE}</gtin><targetMarketCountryCode>752</targetMarketCountryCode></catalogueItemReference>
      <catalogueItemConfirmationStatusDetail>
        <confirmationStatusCatalogueItem><gtin>0${EACH}</gtin></confirmationStatusCatalogueItem>
        <catalogueItemConfirmationStatus>
          <confirmationStatusCode>C1</confirmationStatusCode>
          <confirmationStatusCodeDescription>Too heavy</confirmationStatusCodeDescription>
        </catalogueItemConfirmationStatus>
      </catalogueItemConfirmationStatusDetail>
    </catalogueItemConfirmation>`);
    expect(answers.map(answer => [answer.match, answer.messages.length])).toEqual([
      [{ gtin: CASE, targetMarket: '752' }, 0],
      [{ gtin: `0${EACH}`, targetMarket: '752' }, 1]
    ]);
  });

  it('refuses a file that is no response', () => {
    expect(() => parseGdsnResponse('<order/>')).toThrow('no GS1 response');
    expect(() => parseGdsnResponse('not xml <')).toThrow('not valid XML');
  });

  it('lets a rejection outweigh, and the recipients outweigh the pool', () => {
    const response = (recipient_gln: string, status: 'accepted' | 'rejected' | 'review') => ({
      target_id: 't',
      entity_id: 'e',
      recipient_gln,
      status,
      messages: [],
      received_at: new Date()
    });
    expect(statusOfResponses([])).toBe('sent');
    expect(statusOfResponses([response('', 'accepted'), response('1', 'review')])).toBe('review');
    expect(statusOfResponses([response('', 'rejected'), response('1', 'review')])).toBe('rejected');
  });
});
