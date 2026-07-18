import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { searchMovies, Movie } from '../api/tmdb';
import { Link } from 'react-router-dom';

export function SearchPage() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Movie[]>([]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    const data = await searchMovies(query);
    setResults(data);
  };

  return (
    <motion.div 
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="page-content"
      style={{ marginTop: 60 }}
    >
      <form onSubmit={handleSearch} style={{ marginBottom: 32 }}>
        <input 
          type="text" 
          value={query} 
          onChange={e => setQuery(e.target.value)}
          placeholder="Search for movies, TV shows..."
          style={{
            width: '100%',
            padding: '16px 24px',
            borderRadius: 12,
            border: 'none',
            backgroundColor: 'rgba(255,255,255,0.1)',
            color: 'white',
            fontSize: 18,
            outline: 'none',
            backdropFilter: 'blur(10px)'
          }}
        />
      </form>

      <div className="movies-grid">
        {results.map(movie => (
          <Link to={`/media/${movie.media_type || 'movie'}/${movie.id}`} key={movie.id} style={{ textDecoration: 'none', color: 'inherit' }}>
            <div className="movie-card">
              {movie.poster_path ? (
                <img 
                  src={`https://image.tmdb.org/t/p/w500${movie.poster_path}`} 
                  alt={movie.title || movie.name} 
                  style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 16 }}
                />
              ) : (
                <div style={{ padding: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', textAlign: 'center' }}>
                  {movie.title || movie.name}
                </div>
              )}
            </div>
          </Link>
        ))}
      </div>
    </motion.div>
  );
}
