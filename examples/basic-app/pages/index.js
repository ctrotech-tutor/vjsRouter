export default function HomePage() {
    const element = document.createElement('main');
    element.innerHTML = `
        <h1>Welcome to the vjsrouter Demo!</h1>
        <p>This is the home page, rendered from <code>/pages/index.js</code>.</p>
        <nav>
            <a href="/about">About Page</a>
            <a href="/users/alice">User Profile (Alice)</a>
            <a href="/users/bob">User Profile (Bob)</a>
        </nav>
    `;
    return element;
}
