# Splits a postgres address into the variables the client tools read, so the password never appears in a command line.
pg_env() {
  eval "$(URL="$1" node -e '
    const u = new URL(process.env.URL);
    const q = (v) => "\x27" + String(v).replace(/\x27/g, "\x27\\\x27\x27") + "\x27";
    const vars = { PGHOST: u.hostname, PGPORT: u.port || "5432", PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: u.pathname.slice(1) || "postgres" };
    const ssl = u.searchParams.get("sslmode"); if (ssl) vars.PGSSLMODE = ssl;
    console.log(Object.entries(vars).map(([k, v]) => `export ${k}=${q(v)}`).join("\n"));
  ')"
}
