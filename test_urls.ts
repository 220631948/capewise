
async function testUrls() {
  const urls = [
    'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/EGISViewer/MapServer/57?f=json',
    'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/EGISViewer/MapServer/59?f=json'
  ];
  
  for (const url of urls) {
    console.log(`Testing ${url}...`);
    try {
      const res = await fetch(url);
      console.log(`Status: ${res.status}`);
      const text = await res.text();
      console.log(`Response (first 100 chars): ${text.substring(0, 100)}`);
      try {
        JSON.parse(text);
        console.log('JSON parse succeeded');
      } catch (e) {
        console.log('JSON parse failed');
      }
    } catch (e) {
      console.log(`Error: ${e.message}`);
    }
  }
}

testUrls();
