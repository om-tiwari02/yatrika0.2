// Local preview only. The smoke fixture injects in-memory storage, mail and API clients.
const fs = require('node:fs');
const path = require('node:path');
const fixture = require('./smoke');

const examples = [
  ['Courtyard Rooms', 'hotel', 'Jaipur', '₹1,500–₹2,200/night', 'A quiet courtyard stay with breakfast and a reading room.',
    'Standard double · ₹1,500\nCourtyard suite · ₹2,200', 'bazaar'],
  ['Cedar Loft', 'travel', 'Manali', '₹1,800/night', 'A family-run hill stay with a shared kitchen and mountain views.',
    'Twin room · ₹1,800 per night\nBreakfast included', 'valley'],
  ['Old Town Tiffin', 'food', 'Indore', '₹60–₹180/meal', 'A morning counter serving poha, hot snacks and lunch plates.',
    'Poha · ₹60\nStuffed paratha · ₹110\nLunch thali · ₹180', 'bazaar'],
  ['Valley Shuttle', 'transport', 'Manali', '₹450–₹900/trip', 'Local transfers with pickup from the bus station.',
    'Town centre · ₹450\nValley viewpoint · ₹900', 'valley'],
  ['Pink Lane Walks', 'tours', 'Jaipur', '₹350/person', 'A guided walk through craft markets and historic courtyards.',
    'Two-hour walk · ₹350 per person\nMuseum admission separate', 'bazaar'],
  ['Hilltop Weekends', 'packages', 'Manali', '₹3,200/person', 'A two-day itinerary for small groups, with a guided nature walk.',
    'One night, two meals and a guided walk · ₹3,200 per person\nTravel to Manali separate', 'valley']
];

async function preview(port = 0) {
  const f = await fixture({port, wrapApp(app) {
    const previewApp = require('express')();
    previewApp.get('/preview', (_req, res) => {
      const html = fs.readFileSync(path.join(__dirname, 'businesses.html'), 'utf8');
      res.type('html').send(html
        .replace('<title>Business Portal', '<title>Sample Business Portal')
        .replace('Local directory', 'Demo directory')
        .replace(/<p>Compare stays.*?<\/p>/, '<p>Six fictional listings for testing search, filters and prices. All data stays in this local preview.</p>')
        .replace('</head>', '<style>#openRegisterModalBtn,#openRegisterModalBtn2,#businessesGrid a{display:none!important}</style></head>'));
    });
    previewApp.use(app);
    return previewApp;
  }});
  try {
    const owner = await f.signup('demodirectory');
    for (const [name, category, location, price_range, description, menu_items, photo] of examples) {
      await f.api('businesses', {
        name:'Demo · ' + name, category, location, price_range, description, menu_items,
        image:f.origin + '/assets/' + photo + '.webp'
      }, owner.token);
    }
    return f;
  } catch (err) {
    f.server.close();
    throw err;
  }
}

module.exports = preview;
if (require.main === module) {
  preview(3001).then(f => console.log('Sample business directory', f.origin + '/preview'))
    .catch(err => {console.error(err.message);process.exitCode = 1;});
}
