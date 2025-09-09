import os
from flask import Flask, render_template, request, redirect, url_for, session, send_from_directory
from flask_socketio import SocketIO
from flask_sqlalchemy import SQLAlchemy
from werkzeug.utils import secure_filename

import protocol
# --- App and Database Configuration ---
UPLOAD_FOLDER = 'uploads'
os.makedirs(UPLOAD_FOLDER, exist_ok=True)

app = Flask(__name__)
app.config['SECRET_KEY'] = os.urandom(24)

# Set up the database URI. The database file will be in an 'instance' folder.
app.config['SQLALCHEMY_DATABASE_URI'] = 'sqlite:///users.db'
app.config['SQLALCHEMY_TRACK_MODIFICATIONS'] = False
app.config['UPLOAD_FOLDER'] = UPLOAD_FOLDER

db = SQLAlchemy(app)
socketio = SocketIO(app)

# --- Database Model ---

class User(db.Model):
    """Represents a registered user."""
    id = db.Column(db.Integer, primary_key=True)
    username = db.Column(db.String(80), unique=True, nullable=False)

    def __repr__(self):
        return f'<User {self.username}>'

# --- In-memory store for active users ---
active_users = {} # Maps session ID to username
groups = {} # Maps group name to a set of member usernames

# --- HTTP Routes ---

@app.route('/', methods=['GET', 'POST'])
def login():
    """Handles user registration and login."""
    if request.method == 'POST':
        username = request.form.get('username')
        if not username:
            return render_template('login.html', error='Username is required.')

        user = User.query.filter_by(username=username).first()
        if not user:
            # If user doesn't exist, create a new one
            new_user = User(username=username)
            db.session.add(new_user)
            db.session.commit()

        session['username'] = username
        return redirect(url_for('chat'))

    # If user is already logged in, redirect to chat
    if 'username' in session:
        return redirect(url_for('chat'))

    return render_template('login.html')

@app.route('/chat')
def chat():
    """Displays the main chat room page."""
    username = session.get('username')
    if not username:
        return redirect(url_for('login'))
    return render_template('index.html', username=username)

@app.route('/logout')
def logout():
    """Logs the user out by clearing the session."""
    # The disconnect handler will manage cleanup
    session.pop('username', None)
    return redirect(url_for('login'))

# --- Helper function to broadcast user list ---

def broadcast_user_list():
    """Emits the list of active users to all clients."""
    user_list = list(active_users.values())
    socketio.emit('update_user_list', {'users': user_list}, room='chat_room')
    print(f"Broadcasting user list: {user_list}")

@app.route('/uploads/<filename>')
def uploaded_file(filename):
    """Serves uploaded files."""
    if 'username' not in session:
        return "Unauthorized", 401
    return send_from_directory(app.config['UPLOAD_FOLDER'], filename)


# Register the event handlers
protocol.register_handlers(socketio, app, active_users, groups, broadcast_user_list)

if __name__ == '__main__':
    with app.app_context():
        db.create_all() # Create database tables if they don't exist
    socketio.run(app, debug=True, allow_unsafe_werkzeug=True)