const key = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
console.log("key length:", key.length);
console.log("first 10 chars:", key.substring(0, 10));

let decoded = Buffer.from(key.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
console.log("decoded length:", decoded.length);
console.log("decoded first 20 chars:", decoded.substring(0, 20));
