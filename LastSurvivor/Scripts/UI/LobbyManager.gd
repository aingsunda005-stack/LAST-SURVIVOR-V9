extends Node3D
## 3D Main Lobby controller supporting horizontal turntable character rotation, mode selection, and party launch.

@export var character_turntable: Node3D
@export var rotation_sensitivity: float = 0.01

var dragging_character: bool = false

func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventScreenTouch:
		dragging_character = (event as InputEventScreenTouch).pressed
	elif event is InputEventScreenDrag and dragging_character and character_turntable:
		character_turntable.rotate_y((event as InputEventScreenDrag).relative.x * rotation_sensitivity)

var _is_deploying: bool = false

func start_match() -> void:
	if _is_deploying:
		return
	_is_deploying = true
	var mode_str := "Classic"
	if GameManager.selected_mode == GameManager.MatchMode.RANKED:
		mode_str = "Ranked"
	elif GameManager.selected_mode == GameManager.MatchMode.TRAINING_GROUND:
		mode_str = "Training Ground"
	GameManager.set_state("matchmaking")
	MultiplayerManager.send_packet("match:find", {
		"mode": mode_str,
		"teamSize": "Squad" if mode_str != "Training Ground" else "Solo",
		"region": "ID",
		"characterId": GameManager.selected_character_id
	})

