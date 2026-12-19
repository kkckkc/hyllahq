/** A small ETIM release in the IXF format, for tests. */
export const etimRelease = `<?xml version="1.0" encoding="UTF-8"?>
<ETIM version="9.0">
  <Header><Version>9.0</Version></Header>
  <Units>
    <Unit code="EU000001"><Translation language="en"><Description>Millimetre</Description><Abbreviation>mm</Abbreviation></Translation></Unit>
  </Units>
  <Features>
    <Feature code="EF000001" type="N"><Translation language="en"><Description>Length</Description></Translation><Translation language="sv"><Description>Längd</Description></Translation></Feature>
    <Feature code="EF000002" type="A"><Translation language="en"><Description>Colour</Description></Translation></Feature>
    <Feature code="EF000003" type="L"><Translation language="en"><Description>Waterproof</Description></Translation></Feature>
  </Features>
  <Values>
    <Value code="EV000001"><Translation language="en"><Description>Red</Description></Translation></Value>
    <Value code="EV000002"><Translation language="en"><Description>Blue</Description></Translation></Value>
  </Values>
  <Groups>
    <Group code="EG000001"><Translation language="en"><Description>Cables</Description></Translation></Group>
  </Groups>
  <Classes>
    <Class code="EC000001" group="EG000001">
      <Translation language="en"><Description>Cable</Description></Translation>
      <Translation language="sv"><Description>Kabel</Description></Translation>
      <Features>
        <Feature code="EF000001" type="N" unit="EU000001"/>
        <Feature code="EF000002" type="A"><Values><Value code="EV000001"/><Value code="EV000002"/></Values></Feature>
        <Feature code="EF000003" type="L"/>
      </Features>
    </Class>
  </Classes>
</ETIM>`;
