const express = require('express');
const app = express();
app.get('/:path*', (req, res) => { res.send('matched /*path'); });
app.get('/:path*', (req, res) => { res.send('matched /{path}'); });
const s = app.listen(0, () => {
  require('http').get('http://localhost:' + s.address().port + '/some-route', (res) => {
    let data = '';
    res.on('data', chunk => data += chunk);
    res.on('end', () => { console.log('Response:', res.statusCode, data); process.exit(0); });
  });
});
