const ISO_REGION_CODES = `AF AX AL DZ AS AD AO AI AQ AG AR AM AW AU AT AZ BS BH BD BB BY BE BZ BJ BM BT BO BQ BA BW BV BR IO BN BG BF BI CV KH CM CA KY CF TD CL CN CX CC CO KM CG CD CK CR CI HR CU CW CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FK FO FJ FI FR GF PF TF GA GM GE DE GH GI GR GL GD GP GU GT GG GN GW GY HT HM VA HN HK HU IS IN ID IR IQ IE IM IL IT JM JP JE JO KZ KE KI KP KR KW KG LA LV LB LS LR LY LI LT LU MO MG MW MY MV ML MT MQ MR MU YT MX FM MD MC MN ME MS MA MZ MM NA NR NP NL NC NZ NI NE NG NU NF MK MP NO OM PK PW PS PA PG PY PE PH PN PL PT PR QA RE RO RU RW BL SH KN LC MF PM VC WS SM ST SA SN RS SC SL SG SX SK SI SB SO ZA GS SS ES LK SD SR SJ SE CH SY TW TJ TZ TH TL TG TK TO TT TN TR TM TC TV UG UA AE GB US UM UY UZ VU VE VN VG VI WF EH YE ZM ZW`.split(' ');

const names = new Intl.DisplayNames(['en'], { type: 'region' });

const REGION_MAP = {
  US: 'North America', CA: 'North America', MX: 'North America',
  BR: 'South America', AR: 'South America', CL: 'South America', CO: 'South America', PE: 'South America',
  GB: 'Europe', FR: 'Europe', DE: 'Europe', IT: 'Europe', ES: 'Europe', NL: 'Europe', BE: 'Europe',
  CH: 'Europe', SE: 'Europe', NO: 'Europe', DK: 'Europe', FI: 'Europe', PL: 'Europe', PT: 'Europe',
  IE: 'Europe', AT: 'Europe', GR: 'Europe', CZ: 'Europe', UA: 'Europe', RO: 'Europe', RU: 'Europe',
  IN: 'Asia', CN: 'Asia', JP: 'Asia', KR: 'Asia', SG: 'Asia', ID: 'Asia', MY: 'Asia', TH: 'Asia',
  VN: 'Asia', PH: 'Asia', PK: 'Asia', BD: 'Asia', LK: 'Asia', NP: 'Asia', TW: 'Asia', HK: 'Asia',
  AE: 'Middle East', SA: 'Middle East', IL: 'Middle East', QA: 'Middle East', TR: 'Middle East',
  ZA: 'Africa', NG: 'Africa', EG: 'Africa', KE: 'Africa', MA: 'Africa', ET: 'Africa', GH: 'Africa',
  AU: 'Oceania', NZ: 'Oceania'
};

const ALIAS_MAP = {
  US: ['USA', 'America', 'United States of America'],
  GB: ['UK', 'Britain', 'Great Britain', 'England'],
  AE: ['UAE', 'Emirates'],
  KR: ['South Korea', 'Republic of Korea'],
  KP: ['North Korea'],
  IN: ['Bharat'],
  DE: ['Deutschland'],
  JP: ['Nippon'],
  CN: ['PRC'],
  ZA: ['RSA']
};

export function countryCodeToFlag(code) {
  return String(code || '')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .split('')
    .map((char) => String.fromCodePoint(127397 + char.charCodeAt(0)))
    .join('');
}

export const countries = ISO_REGION_CODES
  .map((code) => ({
    code,
    name: names.of(code),
    flag: countryCodeToFlag(code),
    region: REGION_MAP[code] || 'Global',
    aliases: ALIAS_MAP[code] || []
  }))
  .filter((country) => country.name && country.name !== country.code)
  .sort((a, b) => a.name.localeCompare(b.name));

export const countryByCode = new Map(countries.map((country) => [country.code, country]));

export function getCountry(code) {
  return countryByCode.get(String(code || '').toUpperCase());
}
