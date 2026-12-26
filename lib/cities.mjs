export const CITIES = [
  { slug: 'danang', name: 'Đà Nẵng', lat: 16.0544, lon: 108.2022, region: 'Central coast' },
  { slug: 'hue', name: 'Huế', lat: 16.4637, lon: 107.5909, region: 'Central coast' },
  { slug: 'hcmc', name: 'TP. Hồ Chí Minh', lat: 10.8231, lon: 106.6297, region: 'South' },
  { slug: 'hanoi', name: 'Hà Nội', lat: 21.0285, lon: 105.8542, region: 'North' },
];

export const THRESHOLD_MM = 20;
export const PAYOUT_TIERS_VND = [50000, 100000, 200000];
export const DEFAULT_PAYOUT_VND = 100000;

export const getCity = (slug) => CITIES.find((c) => c.slug === slug) || null;
