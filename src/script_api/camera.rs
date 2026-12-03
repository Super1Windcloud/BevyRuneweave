use bevy::prelude::*;
use bevy_mod_scripting::bindings::{FunctionCallContext, InteropError, WorldExtensions};

/// Portable perspective/look-at control for the existing runtime camera, through BMS.
#[allow(clippy::too_many_arguments)]
pub(super) fn scene_set_camera_3d(
    context: FunctionCallContext,
    x: f32,
    y: f32,
    z: f32,
    target_x: f32,
    target_y: f32,
    target_z: f32,
    fov_degrees: f32,
) -> Result<bool, InteropError> {
    if ![x, y, z, target_x, target_y, target_z, fov_degrees]
        .iter()
        .all(|value| value.is_finite())
        || !(10.0..=140.0).contains(&fov_degrees)
    {
        return Ok(false);
    }
    let position = Vec3::new(x, y, z);
    let target = Vec3::new(target_x, target_y, target_z);
    let direction = target - position;
    if !direction.is_finite()
        || !direction.length_squared().is_finite()
        || direction.length_squared() < 1e-8
    {
        return Ok(false);
    }
    let forward = direction.normalize();
    // A top-down camera also needs a stable, non-collinear up direction.
    let up = if forward.dot(Vec3::Y).abs() > 0.999 {
        Vec3::Z
    } else {
        Vec3::Y
    };
    context.world()?.with_world_mut(|world| {
        let mut query = world.query_filtered::<(&mut Transform, &mut Projection), With<Camera3d>>();
        let Some((mut transform, mut projection)) = query.iter_mut(world).next() else {
            return false;
        };
        transform.set_if_neq(Transform::from_translation(position).looking_at(target, up));
        let fov = fov_degrees.to_radians();
        if matches!(&*projection, Projection::Perspective(perspective) if perspective.fov == fov) {
            return true;
        }
        match &mut *projection {
            Projection::Perspective(perspective) => perspective.fov = fov,
            _ => {
                *projection = Projection::Perspective(PerspectiveProjection {
                    fov,
                    near: 0.1,
                    far: 2000.0,
                    ..default()
                });
            }
        }
        true
    })
}

#[cfg(test)]
mod tests {
    use bevy::asset::Handle;
    use bevy_mod_scripting::{
        asset::{Language, ScriptAsset},
        bindings::{AppScriptFunctionRegistry, CurrentScriptAttachment, WorldGuard},
        script::ScriptAttachment,
    };

    use super::*;

    #[test]
    fn camera_3d_validates_before_mutating_the_real_camera() -> Result<(), InteropError> {
        let mut world = World::new();
        world.init_resource::<AppScriptFunctionRegistry>();
        world.init_resource::<AppTypeRegistry>();
        let camera = world
            .spawn((
                Camera3d::default(),
                Transform::default(),
                Projection::Orthographic(OrthographicProjection::default_3d()),
            ))
            .id();
        let attachment = ScriptAttachment::StaticScript(Handle::<ScriptAsset>::default());
        let cache = WorldGuard::setup_cache(&world, CurrentScriptAttachment(Some(attachment)));
        WorldGuard::with_static_guard(&mut world, cache, |guard| {
            let context = FunctionCallContext::new(Language::Unknown);
            for arguments in [
                [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 60.0],
                [f32::NAN, 1.0, 0.0, 0.0, 0.0, 0.0, 60.0],
                [0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0],
                [0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 180.0],
                [f32::MAX, 0.0, 0.0, -f32::MAX, 0.0, 0.0, 60.0],
            ] {
                let [x, y, z, tx, ty, tz, fov] = arguments;
                assert!(!scene_set_camera_3d(
                    context.clone(),
                    x,
                    y,
                    z,
                    tx,
                    ty,
                    tz,
                    fov
                )?);
            }
            guard.with_world(|world| {
                assert_eq!(
                    *world.get::<Transform>(camera).unwrap(),
                    Transform::default()
                );
                assert!(matches!(
                    world.get::<Projection>(camera),
                    Some(Projection::Orthographic(_))
                ));
            })?;
            assert!(scene_set_camera_3d(
                context.clone(),
                0.0,
                8.0,
                12.0,
                0.0,
                0.0,
                0.0,
                65.0
            )?);
            assert!(scene_set_camera_3d(
                context.clone(),
                0.0,
                8.0,
                0.0,
                0.0,
                0.0,
                0.0,
                70.0
            )?);
            guard.with_world(|world| {
                let transform = world.get::<Transform>(camera).unwrap();
                assert!(transform.rotation.is_finite());
                assert!(transform.forward().dot(Vec3::NEG_Y) > 0.999);
                let Projection::Perspective(projection) = world.get::<Projection>(camera).unwrap()
                else {
                    panic!("perspective camera");
                };
                assert!((projection.fov - 70.0_f32.to_radians()).abs() < 1e-6);
            })?;
            guard.with_world_mut(|world| world.clear_trackers())?;
            assert!(scene_set_camera_3d(
                context.clone(),
                0.0,
                8.0,
                0.0,
                0.0,
                0.0,
                0.0,
                70.0
            )?);
            guard.with_world_mut(|world| {
                assert_eq!(
                    world
                        .query_filtered::<Entity, Changed<Projection>>()
                        .iter(world)
                        .count(),
                    0
                );
                assert_eq!(
                    world
                        .query_filtered::<Entity, Changed<Transform>>()
                        .iter(world)
                        .count(),
                    0
                );
            })?;
            assert!(scene_set_camera_3d(
                context.clone(),
                1.0,
                8.0,
                0.0,
                0.0,
                0.0,
                0.0,
                70.0
            )?);
            guard.with_world_mut(|world| {
                assert_eq!(
                    world
                        .query_filtered::<Entity, Changed<Projection>>()
                        .iter(world)
                        .count(),
                    0
                );
                assert_eq!(
                    world
                        .query_filtered::<Entity, Changed<Transform>>()
                        .iter(world)
                        .count(),
                    1
                );
            })?;
            guard.with_world_mut(|world| {
                world.despawn(camera);
            })?;
            assert!(!scene_set_camera_3d(
                context, 0.0, 8.0, 12.0, 0.0, 0.0, 0.0, 65.0
            )?);
            Ok(())
        })
    }

    #[cfg(all(feature = "lua", any(feature = "js", feature = "typescript")))]
    #[test]
    fn camera_environment_and_display_are_registered_for_lua_and_quickjs()
    -> Result<(), InteropError> {
        use bevy::{
            anti_alias::fxaa::Fxaa,
            camera::{Hdr, RenderTarget},
            light::DirectionalLightShadowMap,
            post_process::bloom::Bloom,
            window::PrimaryWindow,
        };
        use bevy_mod_scripting::{
            bindings::CoreScriptGlobalsPlugin,
            core::{BMSScriptingInfrastructurePlugin, event::CallbackLabel},
            lua::{LuaScriptingPlugin, lua_context_load, lua_handler},
            quickjs::{QuickJsScriptingPlugin, quickjs_context_load, quickjs_handler},
        };
        let mut app = App::new();
        app.add_plugins((
            bevy::app::TaskPoolPlugin::default(),
            bevy::asset::AssetPlugin::default(),
            CoreScriptGlobalsPlugin::default(),
            BMSScriptingInfrastructurePlugin::default(),
            LuaScriptingPlugin::default(),
            QuickJsScriptingPlugin::default(),
            super::super::RuneweaveScriptApiPlugin,
        ));
        app.finish();
        app.world_mut().init_resource::<Assets<Image>>();
        app.world_mut().init_resource::<DirectionalLightShadowMap>();
        let window = app
            .world_mut()
            .spawn((Window::default(), PrimaryWindow))
            .id();
        app.world_mut().spawn(Camera2d);
        let camera = app
            .world_mut()
            .spawn((
                Camera3d::default(),
                Transform::default(),
                Projection::default(),
                Msaa::Sample4,
            ))
            .id();
        let sun = app.world_mut().spawn(DirectionalLight::default()).id();
        let attachment = ScriptAttachment::StaticScript(Handle::<ScriptAsset>::default());
        let world_id = app.world().id();
        let cache = WorldGuard::setup_cache(
            app.world(),
            CurrentScriptAttachment(Some(attachment.clone())),
        );
        WorldGuard::with_static_guard(app.world_mut(), cache, |guard| {
            let mut js = quickjs_context_load(
                &attachment,
                br#"
                function on_script_loaded() {
                    const desktop = ['windows', 'macos', 'linux'].includes(app_platform());
                    if (window_set_display(800, 600, false) !== desktop) throw Error("window mode");
                    if (scene_set_render_scale(50) !== desktop) throw Error("render scale");
                    if (scene_set_shadow_quality(1) !== desktop) throw Error("shadow quality");
                    if (scene_set_graphics(true, true, true) !== desktop) throw Error("graphics settings");
                    if (!scene_set_camera_3d(1, 8, 12, 1, 0, 0, 65)) throw Error("camera");
                    if (scene_set_camera_3d(99, 99, 99, 0, 0, 0, 180)) throw Error("invalid FOV");
                    if (!scene_set_environment('{"ambient":[0.2,0.3,0.4],"brightness":350,"sun":[0.2,0.2,0.3],"illuminance":6000,"direction":[-1,2,1],"background":[0.3,0.4,1],"fog":{"color":[0.1,0.2,0.3,0.5],"start":20,"end":160},"shadows":true}')) throw Error("environment");
                    if (scene_set_environment('{}')) throw Error("invalid environment");
                }
            "#,
                world_id,
            )?;
            quickjs_handler(
                Vec::new(),
                &attachment,
                &CallbackLabel::from("on_script_loaded"),
                &mut js,
                world_id,
            )?;
            let check = |shadows, width, map_size, effects| {
                guard.with_world(|world| {
                    if cfg!(any(
                        target_os = "windows",
                        target_os = "macos",
                        target_os = "linux"
                    )) {
                        assert_eq!(world.get::<Window>(window).unwrap().width(), width);
                        assert_eq!(world.resource::<DirectionalLightShadowMap>().size, map_size);
                        assert_eq!(world.get::<Fxaa>(camera).is_some(), effects);
                        assert_eq!(world.get::<Bloom>(camera).is_some(), effects);
                        assert_eq!(world.get::<Hdr>(camera).is_some(), effects);
                        assert_eq!(
                            world.get::<Msaa>(camera).copied(),
                            Some(if effects { Msaa::Off } else { Msaa::Sample4 })
                        );
                        assert_eq!(
                            world.get::<DirectionalLight>(sun).unwrap().illuminance,
                            if effects { 6000.0 } else { 0.0 }
                        );
                        assert!(matches!(
                            world.get::<RenderTarget>(camera),
                            Some(RenderTarget::Image(_))
                        ));
                    }
                    assert_eq!(
                        world.get::<Transform>(camera).unwrap().translation,
                        Vec3::new(1.0, 8.0, 12.0)
                    );
                    let Projection::Perspective(perspective) =
                        world.get::<Projection>(camera).unwrap()
                    else {
                        panic!("perspective camera");
                    };
                    assert!((perspective.fov - 65.0_f32.to_radians()).abs() < 1e-6);
                    assert_eq!(world.resource::<GlobalAmbientLight>().brightness, 350.0);
                    assert!(world.get::<bevy::pbr::DistanceFog>(camera).is_some());
                    assert_eq!(
                        world
                            .get::<DirectionalLight>(sun)
                            .unwrap()
                            .shadow_maps_enabled,
                        shadows
                    );
                })
            };
            check(true, 800.0, 512, true)?;
            let mut lua = lua_context_load(
                &attachment,
                br#"
                function on_script_loaded()
                    local platform = app_platform()
                    local desktop = platform == 'windows' or platform == 'macos' or platform == 'linux'
                    assert(window_set_display(960, 540, false) == desktop)
                    assert(scene_set_render_scale(125) == desktop)
                    assert(scene_set_shadow_quality(2) == desktop)
                    assert(scene_set_graphics(false, false, false) == desktop)
                    assert(scene_set_camera_3d(1, 8, 12, 1, 0, 0, 65))
                    assert(not scene_set_camera_3d(99, 99, 99, 0, 0, 0, 180))
                    assert(scene_set_environment('{"ambient":[0.2,0.3,0.4],"brightness":350,"sun":[0.2,0.2,0.3],"illuminance":6000,"direction":[-1,2,1],"background":[0.3,0.4,1],"fog":{"color":[0.1,0.2,0.3,0.5],"start":20,"end":160},"shadows":false}'))
                    assert(not scene_set_environment('{}'))
                end
            "#,
                world_id,
            )?;
            lua_handler(
                Vec::new(),
                &attachment,
                &CallbackLabel::from("on_script_loaded"),
                &mut lua,
                world_id,
            )?;
            check(false, 960.0, 1024, false)
        })
    }
}
