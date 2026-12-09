import type { Story } from './feed';
const url =
  'https://science.nasa.gov/missions/webb/nasas-webb-takes-star-filled-portrait-of-pillars-of-creation/';
export const webbArchive: Story = {
  id: url,
  url,
  publisher: 'https://www.nasa.gov/',
  source: 'NASA',
  official: true,
  archive: true,
  date: Date.UTC(2022, 9, 19, 12),
  title: 'NASA’s Webb Takes Star-Filled Portrait of Pillars of Creation',
  summary:
    'Webb’s near-infrared view reveals newborn stars in the dense gas and dust of the Eagle Nebula.',
  body: 'NASA’s James Webb Space Telescope has captured a lush, highly detailed landscape – the iconic Pillars of Creation – where new stars are forming within dense clouds of gas and dust.\n\nWebb’s new view of the Pillars of Creation, which were first made famous when imaged by NASA’s Hubble Space Telescope in 1995, will help researchers revamp their models of star formation by identifying far more precise counts of newly formed stars, along with the quantities of gas and dust in the region.',
  image:
    'https://assets.science.nasa.gov/dynamicimage/assets/science/missions/webb/science/2022/10/STScI-01GGF8H15VZ09MET9HFBRQX4S3.png?w=739&h=900&fit=clip',
  credit: 'NASA, ESA, CSA, STScI',
};
