const express = require('express');
const app = express();
try {
  app.get('/:all*', (req, res) => {
    res.send('matched *all');
  });
} catch (e) {}
app.use((req, res) => res.status(404).send('404 Not Found'));
const s = app.listen(0, () => {
  require('http').get('http://localhost:' + s.address().port + '/some-route', (res) => {
    let data = '';
    res.on('data', (chunk) => (data += chunk));
    res.on('end', () => {
      console.log('Response:', res.statusCode, data);
      process.exit(0);
    });
  });
});
