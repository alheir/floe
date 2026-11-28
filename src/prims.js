// Primitivas iCE40 como caja negra (texto Verilog que synth.js agrega siempre).
export default `
// Primitivas iCE40 como caja negra: Yosys no las aplana y sim.js les da comportamiento
// (SB_HFOSC define el clock, SB_IO de entrada copia el pin, SB_RGBA_DRV prende el LED).
// Puertos y parámetros como en la librería de Lattice, para que los top_*.v compilen tal cual.
(* blackbox *)
module SB_HFOSC #(parameter CLKHF_DIV = "0b00") (
    input  CLKHFPU, CLKHFEN,
    input  TRIM0, TRIM1, TRIM2, TRIM3, TRIM4, TRIM5, TRIM6, TRIM7, TRIM8, TRIM9,
    output CLKHF
);
endmodule

(* blackbox *)
module SB_IO #(
    parameter [5:0] PIN_TYPE = 6'b000000,
    parameter [0:0] PULLUP = 1'b0,
    parameter [0:0] NEG_TRIGGER = 1'b0,
    parameter IO_STANDARD = "SB_LVCMOS"
) (
    inout  PACKAGE_PIN,
    input  LATCH_INPUT_VALUE, CLOCK_ENABLE, INPUT_CLK, OUTPUT_CLK, OUTPUT_ENABLE,
    input  D_OUT_0, D_OUT_1,
    output D_IN_0, D_IN_1
);
endmodule

(* blackbox *)
module SB_RGBA_DRV #(
    parameter CURRENT_MODE = "0b0",
    parameter RGB0_CURRENT = "0b000000",
    parameter RGB1_CURRENT = "0b000000",
    parameter RGB2_CURRENT = "0b000000"
) (
    input  CURREN, RGBLEDEN, RGB0PWM, RGB1PWM, RGB2PWM,
    output RGB0, RGB1, RGB2
);
endmodule
`;
