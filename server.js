const express = require('express');
const multer = require('multer');
const path = require('path');
const app = express();
const port = 9000;

// Set up storage for uploaded files
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, 'uploads');
  },
  filename: (req, file, cb) => {
    cb(null, `${file.fieldname}-${Date.now()}${path.extname(file.originalname)}`);
  }
});
const upload = multer({ storage: storage });

// Middleware to serve static files
app.use(express.static(__dirname));
app.use('/uploads', express.static('uploads'));

// Handle file upload
app.post('/upload', upload.single('djFile'), (req, res) => {
  if (!req.file) {
    return res.status(400).send('No file uploaded.');
  }
  res.send({ path: `/uploads/${req.file.filename}` });
});

// Start server
app.listen(port, () => {
  console.log(`Server running at http://localhost:${port}`);
});