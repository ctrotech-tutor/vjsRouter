export default function HomePage() {
    const element = document.createElement('main');
    element.innerHTML = `
        <nav>
            <a href="/">Home</a>
            <a href="/about">About</a>
            <a href="/user/ctrotech">View Profile</a>
        </nav>
        <h1>Welcome to vjsrouter!</h1>
        <p>This entire application is running without any build tools or CLI.</p>
        <p>It works by using the vjsrouter library from a CDN and a manually created <code>routes.json</code> file.</p>
    `;
    return element;
}
