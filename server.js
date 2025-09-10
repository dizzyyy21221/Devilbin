const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const cors = require('cors');
const bodyParser = require('body-parser');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(bodyParser.json({ limit: '10mb' }));
app.use(bodyParser.urlencoded({ extended: true, limit: '10mb' }));
app.use(express.static(__dirname));

// Initialize database
const db = new sqlite3.Database('./devilbin.db', (err) => {
  if (err) {
    console.error('Error opening database:', err.message);
  } else {
    console.log('Connected to SQLite database.');
  }
});

// Create tables if they don't exist
db.serialize(() => {
  // Users table
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    email TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  // Pastes table
  db.run(`CREATE TABLE IF NOT EXISTS pastes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    paste_id TEXT UNIQUE NOT NULL,
    title TEXT DEFAULT 'Untitled',
    content TEXT NOT NULL,
    user_id INTEGER,
    is_public BOOLEAN DEFAULT 1,
    is_looser BOOLEAN DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users (id)
  )`);

  // Insert some sample pastes
  db.run(`INSERT OR IGNORE INTO pastes (paste_id, title, content) VALUES 
    ('abc123', 'Welcome to Devilbin', 'This is a sample paste. Create your own!'),
    ('def456', 'How to use', 'Just go to Add Paste and type your content')`);
});

// Helper functions for database operations
const dbGet = (sql, params) => {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
};

const dbAll = (sql, params) => {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

const dbRun = (sql, params) => {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function(err) {
      if (err) reject(err);
      else resolve({ id: this.lastID, changes: this.changes });
    });
  });
};

// API Routes

// Get all public pastes
app.get('/api/pastes', async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const offset = (page - 1) * limit;
    
    const pastes = await dbAll(
      `SELECT paste_id, title, created_at FROM pastes 
       WHERE is_public = 1 ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [limit, offset]
    );
    
    const total = await dbGet('SELECT COUNT(*) as count FROM pastes WHERE is_public = 1');
    
    res.json({
      pastes,
      total: total.count,
      page,
      totalPages: Math.ceil(total.count / limit)
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get a specific paste
app.get('/api/pastes/:id', async (req, res) => {
  try {
    const paste = await dbGet(
      'SELECT * FROM pastes WHERE paste_id = ?',
      [req.params.id]
    );
    
    if (!paste) {
      return res.status(404).json({ error: 'Paste not found' });
    }
    
    res.json(paste);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Create a new paste
app.post('/api/pastes', async (req, res) => {
  try {
    const { content, title = 'Untitled', isPublic = true, userId = null } = req.body;
    const pasteId = uuidv4().substring(0, 8);
    
    await dbRun(
      `INSERT INTO pastes (paste_id, title, content, user_id, is_public) 
       VALUES (?, ?, ?, ?, ?)`,
      [pasteId, title, content, userId, isPublic ? 1 : 0]
    );
    
    res.json({ id: pasteId, message: 'Paste created successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get hall of loosers
app.get('/api/loosers', async (req, res) => {
  try {
    const pastes = await dbAll(
      `SELECT paste_id, title, created_at FROM pastes 
       WHERE is_looser = 1 ORDER BY created_at DESC`
    );
    
    res.json(pastes);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// User registration
app.post('/api/register', async (req, res) => {
  try {
    const { username, password, email } = req.body;
    
    // Check if user already exists
    const existingUser = await dbGet(
      'SELECT id FROM users WHERE username = ?',
      [username]
    );
    
    if (existingUser) {
      return res.status(400).json({ error: 'Username already exists' });
    }
    
    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);
    
    // Insert new user
    const result = await dbRun(
      'INSERT INTO users (username, password, email) VALUES (?, ?, ?)',
      [username, hashedPassword, email]
    );
    
    res.json({ id: result.id, message: 'User created successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// User login
app.post('/api/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    
    // Find user
    const user = await dbGet(
      'SELECT * FROM users WHERE username = ?',
      [username]
    );
    
    if (!user) {
      return res.status(400).json({ error: 'Invalid credentials' });
    }
    
    // Check password
    const validPassword = await bcrypt.compare(password, user.password);
    if (!validPassword) {
      return res.status(400).json({ error: 'Invalid credentials' });
    }
    
    // Return user info (excluding password)
    const { password: _, ...userWithoutPassword } = user;
    res.json(userWithoutPassword);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get user pastes
app.get('/api/user/:id/pastes', async (req, res) => {
  try {
    const pastes = await dbAll(
      `SELECT paste_id, title, created_at FROM pastes 
       WHERE user_id = ? ORDER BY created_at DESC`,
      [req.params.id]
    );
    
    res.json(pastes);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Serve the main page
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'devilbin.html'));
});

// Start server
app.listen(PORT, () => {
  console.log(`Devilbin server running on port ${PORT}`);
  console.log(`Open http://localhost:${PORT} in your browser`);
});