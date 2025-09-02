export default function AboutPage() {
    const element = document.createElement('main');
    element.innerHTML = `
        <nav>
            <a href="/">Home</a>
            <a href="/about">About</a>
            <a href="/user/ctrotech">View Profile</a>
        </nav>
        <h1>About vjsrouter</h1>
        <p>This library makes it easy to create Single Page Applications with vanilla JavaScript, offering a simple routing solution inspired by modern frameworks.</p>
    `;
    return element;
}
