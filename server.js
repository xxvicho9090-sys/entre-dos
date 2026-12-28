// Servidor local (y Render). En Vercel se usa api/index.js.
import app from './app.js';

const PORT = process.env.PORT || 3300;
app.listen(PORT, () => console.log(`Entre dos en http://localhost:${PORT}`));
