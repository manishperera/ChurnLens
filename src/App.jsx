import { useEffect, useState } from "react";
import Login from "./Login";
import Dashboard from "./Dashboard";
import { getToken, getRole, clearAuth } from "./utils/auth";

export default function App() {
  const [token, setToken] = useState(getToken());
  const [role, setRole] = useState(getRole());

  useEffect(() => {
    setToken(getToken());
    setRole(getRole());
  }, []);

  const handleLoginSuccess = () => {
    setToken(getToken());
    setRole(getRole());
  };

  const handleLogout = () => {
    clearAuth();
    setToken(null);
    setRole("analyst");
  };

  return (
    <>
      {!token ? (
        <Login onSuccess={handleLoginSuccess} />
      ) : (
        <Dashboard role={role} onLogout={handleLogout} />
      )}
      <footer className="global-footer">
        Developed by <a href="https://www.linkedin.com/in/manish-perera-869457251" target="_blank" rel="noopener noreferrer">Manish Perera</a>
      </footer>
    </>
  );
}
