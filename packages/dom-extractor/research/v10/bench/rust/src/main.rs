// Run pinned Firecrawl Local's parser in-process, without its network/browser layer.
#![allow(dead_code)]
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::{
    collections::HashMap,
    io::{self, BufRead},
    time::Instant,
};
use url::Url;
mod html;
mod markdown;
use html::TransformHtmlOptions;
include!("parser.rs");

fn main() {
    let options = ScrapeOptions::default();
    for input in io::stdin().lock().lines().map_while(Result::ok) {
        let (url, raw): (String, String) = serde_json::from_str(&input).unwrap();
        let now = Instant::now();
        let result = process_html(
            raw,
            &Url::parse(&url).unwrap(),
            &options,
            &[Format::Html, Format::Markdown],
        );
        let ms = now.elapsed().as_secs_f64() * 1000.;
        println!("{}", json!([ms, result.ok()]));
    }
}
