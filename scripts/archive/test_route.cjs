const express = require('express');
const app = express();
app.get('/:all*', (req, res) => {
  res.send('ok');
});
const server = app.listen(3002, async () => {
  try {
    const res = await fetch('http://localhost:3002/some/path');
    console.log(res.status);
    server.close();
  } catch (e) {
    console.error(e);
    server.close();
  }
});
