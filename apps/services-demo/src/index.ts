import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { services, getAllStatus, getServiceList } from './services/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);

app.use(express.json());

// CORS
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Serve static files from public directory
app.use(express.static(path.join(__dirname, '../public')));

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// List available services
app.get('/api/services', (req, res) => {
  res.json({ services: getServiceList() });
});

// Get status of all services
app.get('/api/status', async (req, res) => {
  try {
    const statuses = await getAllStatus();
    res.json({
      timestamp: new Date().toISOString(),
      services: statuses,
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to get service statuses' });
  }
});

// Get status of specific service
app.get('/api/status/:service', async (req, res) => {
  const serviceName = req.params.service.toLowerCase();
  const service = services[serviceName as keyof typeof services];

  if (!service) {
    return res.status(404).json({
      error: `Service '${serviceName}' not found`,
      available: Object.keys(services),
    });
  }

  try {
    const status = await service.getStatus();
    res.json(status);
  } catch (error) {
    res.status(500).json({ error: 'Failed to get service status' });
  }
});

// Start server
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Services Demo API running on port ${PORT}`);
  console.log(`Health: http://localhost:${PORT}/health`);
  console.log(`Status: http://localhost:${PORT}/api/status`);
  console.log(`UI: http://localhost:${PORT}/`);
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully');
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('SIGINT received, shutting down gracefully');
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});
