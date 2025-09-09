import os
from flask import request, session, url_for
from flask_socketio import emit, join_room
from werkzeug.utils import secure_filename

def register_handlers(socketio, app, active_users, groups, broadcast_user_list):
    """Registers all WebSocket event handlers."""

    @socketio.on('connect')
    def handle_connect():
        """A client has connected to the WebSocket."""
        if 'username' not in session:
            return # Disallow connection if not logged in
        print(f"Client connected: {request.sid}")

    @socketio.on('join')
    def handle_join(data):
        """Client requests to join the chat room."""
        username = session.get('username')
        if not username:
            return
        room = 'chat_room'
        join_room(room) # All users join the main public room

        # Add user to active list and broadcast the new list
        active_users[request.sid] = username
        broadcast_user_list()

        # Also join any groups the user is a member of
        for group_name, members in groups.items():
            if username in members:
                join_room(group_name)
                # Notify the user they've been added to a group chat room
                emit('group_joined', {'group_name': group_name, 'members': list(members)})

        # Announce to the room that a new user has joined
        emit('status', {'msg': f'{username} has joined the chat.'}, room=room)

    @socketio.on('send_message')
    def handle_send_message(data):
        """A client sends a message."""
        username = session.get('username')
        if not username:
            return
        room = 'chat_room'
        message_text = data.get('message')
        if message_text:
            if data.get('is_file'):
                filename = secure_filename(data['filename'])
                file_path = os.path.join(app.config['UPLOAD_FOLDER'], filename)
                with open(file_path, 'wb') as f:
                    f.write(data['message'])
                
                file_url = url_for('uploaded_file', filename=filename, _external=True)
                emit('new_message', {'msg': f'<a href="{file_url}" target="_blank">Download {filename}</a>', 'user': username}, room=room)
            else:
                # Broadcast the text message to everyone in the room
                emit('new_message', {'msg': message_text, 'user': username}, room=room)

    @socketio.on('send_private_message')
    def handle_send_private_message(data):
        """A client sends a private message to another client."""
        sender_username = session.get('username')
        recipient_username = data.get('recipient')
        message_text = data.get('message')

        if not sender_username or not recipient_username or not message_text:
            return

        # Find the recipient's session ID (sid)
        recipient_sid = None
        for sid, username in active_users.items():
            if username == recipient_username:
                recipient_sid = sid
                break

        if recipient_sid:
            if data.get('is_file'):
                filename = secure_filename(data['filename'])
                file_path = os.path.join(app.config['UPLOAD_FOLDER'], filename)
                with open(file_path, 'wb') as f:
                    f.write(data['message'])
                
                file_url = url_for('uploaded_file', filename=filename, _external=True)
                payload = {'msg': f'<a href="{file_url}" target="_blank">Download {filename}</a>', 'sender': sender_username, 'recipient': recipient_username}
            else:
                payload = {'msg': message_text, 'sender': sender_username, 'recipient': recipient_username}

            # Emit to the recipient and back to the sender
            emit('private_message', payload, room=recipient_sid)
            emit('private_message', payload, room=request.sid)

    @socketio.on('create_group')
    def handle_create_group(data):
        """Creates a new group chat."""
        group_name = data.get('group_name')
        members = data.get('members')
        creator = session.get('username')

        if not group_name or not members or group_name in groups:
            return

        members_set = set(members)
        members_set.add(creator)
        groups[group_name] = members_set

        for sid, username in active_users.items():
            if username in members_set:
                join_room(group_name, sid=sid)
                emit('group_created', {'group_name': group_name, 'members': list(members_set)}, room=sid)

    @socketio.on('send_group_message')
    def handle_send_group_message(data):
        """Handles messages sent to a group."""
        sender_username = session.get('username')
        group_name = data.get('group_name')
        message_text = data.get('message')

        if not sender_username or not group_name or not message_text:
            return

        if group_name in groups and sender_username in groups[group_name]:
            if data.get('is_file'):
                filename = secure_filename(data['filename'])
                file_path = os.path.join(app.config['UPLOAD_FOLDER'], filename)
                with open(file_path, 'wb') as f:
                    f.write(data['message'])
                
                file_url = url_for('uploaded_file', filename=filename, _external=True)
                payload = {'msg': f'<a href="{file_url}" target="_blank">Download {filename}</a>', 'sender': sender_username, 'group_name': group_name}
            else:
                payload = {'msg': message_text, 'sender': sender_username, 'group_name': group_name}
            emit('group_message', payload, room=group_name)

    @socketio.on('quit_group')
    def handle_quit_group(data):
        """Handles a user leaving a group."""
        username = session.get('username')
        group_name = data.get('group_name')

        if not username or not group_name or group_name not in groups:
            return

        if username in groups[group_name]:
            # Remove user from group record
            groups[group_name].remove(username)
            # Remove user from Socket.IO room
            from flask_socketio import leave_room
            leave_room(group_name)
            # Notify remaining members
            emit('group_message', {'msg': f'{username} has left the group.', 'sender': 'System', 'group_name': group_name}, room=group_name)
            # Send the updated member list to the remaining members
            if groups[group_name]: # Check if group is not empty
                updated_members_list = list(groups[group_name])
                emit('group_updated', {'group_name': group_name, 'members': updated_members_list}, room=group_name)

    @socketio.on('disconnect')
    def handle_disconnect():
        """A client has disconnected."""
        username = active_users.pop(request.sid, None)
        if username:
            print(f"Client {username} ({request.sid}) disconnected")

            # Remove user from any groups they were in
            groups_to_update = []
            for group_name, members in groups.items():
                if username in members:
                    members.remove(username)
                    groups_to_update.append(group_name)
            
            for group_name in groups_to_update:
                emit('group_message', {'msg': f'{username} has left the group.', 'sender': 'System', 'group_name': group_name}, room=group_name)
                emit('group_updated', {'group_name': group_name, 'members': list(groups[group_name])}, room=group_name)

            socketio.emit('status', {'msg': f'{username} has left the chat.'}, room='chat_room')
            broadcast_user_list()
        else:
            print(f"Client disconnected: {request.sid}")