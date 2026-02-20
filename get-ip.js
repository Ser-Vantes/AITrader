import fetch from 'node-fetch';

async function getIP() {
  try {
    const response = await fetch('https://api.ipify.org?format=json');
    const data = await response.json();
    console.log('Your public IP address:', data.ip);
  } catch (error) {
    console.error('Error fetching IP:', error.message);
  }
}

getIP();
