// The unit tests never reach a database, the city or the LLM, but importing the code needs these settings to exist.
const standIns = {
  DATABASE_URL: "postgres://nobody@localhost:1/none", CITY_URL: "http://localhost:1", CITY_KEY: "none", OPENAI_API_KEY: "none",
  AUTH_SECRET: "a-stand-in-secret-for-the-unit-tests", ADMIN_EMAIL: "admin@example.test", ADMIN_PASSWORD: "stand-in-password",
};
Object.assign(process.env, standIns);
