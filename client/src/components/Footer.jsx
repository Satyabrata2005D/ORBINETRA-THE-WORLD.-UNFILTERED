import { Link } from 'react-router-dom';
import { useApp } from '../context/AppContext.jsx';
import BrandMark from './BrandMark.jsx';

export default function Footer() {
  const { replayIntro } = useApp();

  return (
    <footer className="site-footer">
      <div className="container">
        <div className="footer-grid">
          <div className="footer-brand">
            <Link to="/" className="brand" aria-label="ORBINETRA — THE WORLD. UNFILTERED.">
              <BrandMark size="lg" showTagline onDark />
            </Link>
            <p>
              A Global Live News, Historical News and World Events Intelligence Platform pairing verified publisher attribution with interactive 3D geographic exploration.
            </p>
          </div>

          <div className="footer-col">
            <h4>News Desks</h4>
            <ul>
              <li><Link to="/latest">Latest News</Link></li>
              <li><Link to="/breaking">Breaking News</Link></li>
              <li><Link to="/world">World News</Link></li>
              <li><Link to="/category/politics">Politics</Link></li>
              <li><Link to="/category/business">Business</Link></li>
              <li><Link to="/category/technology">Technology</Link></li>
            </ul>
          </div>

          <div className="footer-col">
            <h4>More Coverage</h4>
            <ul>
              <li><Link to="/category/science">Science</Link></li>
              <li><Link to="/category/health">Health</Link></li>
              <li><Link to="/category/sports">Sports</Link></li>
              <li><Link to="/category/entertainment">Entertainment</Link></li>
              <li><Link to="/category/education">Education</Link></li>
              <li><Link to="/category/environment">Environment</Link></li>
            </ul>
          </div>

          <div className="footer-col">
            <h4>Platform</h4>
            <ul>
              <li><Link to="/country">Country Explorer</Link></li>
              <li><Link to="/search">Global Search</Link></li>
              <li><Link to="/saved">Saved Articles</Link></li>
              <li><Link to="/profile">User Profile</Link></li>
              <li><Link to="/settings">Settings</Link></li>
              <li><Link to="/about">About ORBINETRA</Link></li>
              <li><Link to="/contact">Contact &amp; Support</Link></li>
              <li>
                <button
                  type="button"
                  onClick={replayIntro}
                  style={{ background: 'transparent', border: 0, padding: 0, color: 'inherit', cursor: 'pointer', font: 'inherit' }}
                >
                  Replay Intro
                </button>
              </li>
            </ul>
          </div>
        </div>

        <div className="footer-bottom">
          <span>© {new Date().getFullYear()} ORBINETRA · THE WORLD. UNFILTERED. Built with MongoDB, Express, React, Node.js &amp; Three.js.</span>
          <span>Source attribution &amp; original publisher links are always preserved.</span>
        </div>
      </div>
    </footer>
  );
}
